import type { Keypair } from "@stellar/stellar-sdk";
import { TEST_BANK } from "./bank.ts";
import { UserError, type Freelancer } from "./freelancer.ts";
import { formatAmount } from "./money.ts";
import * as stellar from "./stellar.ts";
import type { ClientSummary } from "./store.ts";

const LINK_TIME = 10 * 60_000; // how long a prepared transaction can be signed for

type Prepared = { clientId: string; kind: "test-usdc" | "payment"; amount: bigint; until: number };
type Network = Pick<typeof stellar,
  "createFeePayer" | "createTestAccount" | "isWalletAddress" | "payClient" | "sendSigned" | "transactionHash" | "unsignedPayment" | "unsignedTestUsdc" | "walletUsdc">;

/** What a client can do with their link: see what they owe, and pay it. */
export class Payments {
  private prepared = new Map<string, Prepared>();
  private paying = new Set<string>();
  // One per client: an account's transactions must go in order, so sharing one would let clients block each other.
  private feePayers = new Map<string, Promise<Keypair>>();
  private freelancer: Pick<Freelancer, "store" | "phase">;
  private network: Network;
  private matchTime: number;

  constructor(freelancer: Pick<Freelancer, "store" | "phase">, network: Network = stellar, matchTime = 30_000) {
    this.freelancer = freelancer;
    this.network = network;
    this.matchTime = matchTime;
  }

  /** Everything the client's page may know. Nothing about other clients or the balance. */
  request(clientId: string) {
    const client = this.client(clientId);
    const last = this.freelancer.store.payments().filter((p) => p.clientId === clientId).sort((a, b) => b.paidAt - a.paidAt)[0];
    return {
      to: TEST_BANK.name, name: client.name, note: client.note, left: formatAmount(left(client)),
      received: formatAmount(client.received), paid: left(client) === 0n, paying: this.paying.has(clientId),
      last: last ? { tx: last.tx, paidAt: last.paidAt } : null,
    };
  }

  /** The next thing for the client's own wallet to sign: free test USDC if it has too little, then the payment. */
  async forWallet(clientId: string, wallet: string) {
    const amount = this.owed(clientId);
    if (!this.network.isWalletAddress(wallet)) throw new UserError("that is not a stellar wallet address");
    const feePayer = await this.feePayer(clientId);
    const missing = amount - (await this.network.walletUsdc(wallet));
    const kind = missing > 0n ? "test-usdc" : "payment";
    const xdr = kind === "test-usdc"
      ? await this.network.unsignedTestUsdc(feePayer, wallet, formatAmount(missing))
      : await this.network.unsignedPayment(feePayer, wallet, this.client(clientId).address, amount);

    for (const [hash, old] of this.prepared) if (old.until < Date.now()) this.prepared.delete(hash);
    this.prepared.set(this.network.transactionHash(xdr), { clientId, kind, amount, until: Date.now() + LINK_TIME });
    return { kind, xdr };
  }

  /** Sends what the wallet signed, but only if it is exactly what we prepared for this client. */
  async signed(clientId: string, xdr: string) {
    let hash = "";
    try { hash = this.network.transactionHash(xdr); } catch { /* refused below */ }
    const prepared = this.prepared.get(hash);
    if (!prepared || prepared.clientId !== clientId || prepared.until < Date.now()) {
      throw new UserError("that request is too old or was changed. nothing was sent, try again.");
    }
    if (prepared.kind === "test-usdc") {
      this.prepared.delete(hash);
      await this.network.sendSigned(xdr).catch(noTestUsdc);
      return this.request(clientId);
    }
    if (this.owed(clientId) !== prepared.amount) throw new UserError("the amount has changed since. nothing was sent, try again.");
    return this.pay(clientId, () => {
      this.prepared.delete(hash);
      return this.network.sendSigned(xdr);
    });
  }

  /** For trying the page without a wallet: a brand new testnet account pays instead. */
  withTestMoney(clientId: string) {
    const amount = this.owed(clientId);
    return this.pay(clientId, async () => {
      const payer = await this.network.createTestAccount(formatAmount(amount)).catch(noTestUsdc);
      return this.network.payClient(payer, this.client(clientId).address, amount);
    });
  }

  /** One payment at a time for each client, finished only when the watcher has seen it land. */
  private async pay(clientId: string, send: () => Promise<{ hash: string }>) {
    this.paying.add(clientId);
    try {
      const { hash } = await send().catch((error) => {
        if (error instanceof UserError) throw error;
        console.error(error);
        throw new UserError("this payment is not confirmed. wait a minute and open the link again before paying.");
      });
      const deadline = Date.now() + this.matchTime;
      while (!this.freelancer.store.payments().some((p) => p.tx === hash)) {
        if (Date.now() > deadline) throw new UserError("your payment was sent. it will show here in a minute, so do not pay again.");
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      this.paying.delete(clientId);
    }
    return this.request(clientId);
  }

  private feePayer(clientId: string): Promise<Keypair> {
    const known = this.feePayers.get(clientId);
    if (known) return known;
    const created = this.network.createFeePayer().catch((error) => {
      this.feePayers.delete(clientId);
      console.error(error);
      throw new UserError("testnet is busy. nothing was paid. try again in a moment.");
    });
    this.feePayers.set(clientId, created);
    return created;
  }

  private client(id: string): ClientSummary {
    const client = this.freelancer.store.client(id);
    if (!client) throw new UserError("this link does not belong to anyone. check it with whoever sent it.");
    return client;
  }

  private owed(clientId: string): bigint {
    const amount = left(this.client(clientId));
    if (this.freelancer.phase !== "ready") throw new UserError("this page is still starting. try again in a moment.");
    if (this.paying.has(clientId)) throw new UserError("a payment is already on its way");
    if (amount === 0n) throw new UserError("this is already paid");
    return amount;
  }
}

const left = (c: ClientSummary) => (c.received >= c.asked ? 0n : c.asked - c.received);

function noTestUsdc(error: unknown): never {
  console.error(error);
  throw new UserError("testnet could not give that much test USDC. nothing was paid. try again, or ask for a smaller amount.");
}
