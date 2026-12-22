import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { MAX_WITHDRAWAL, MIN_WITHDRAWAL, finishWithdrawal, startWithdrawal } from "./bank.ts";
import { accountUsdc, clientAddress, createTestAccount, deployInbox, oldestLedger, usdcBalance } from "./stellar.ts";
import { Store, type ClientSummary, type Withdrawal } from "./store.ts";
import { newClientId, readNewPayments } from "./watcher.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isOpen = (w: Withdrawal) => w.step !== "completed" && w.step !== "failed";

/** A mistake the person can fix. Its message is safe to show them. */
export class UserError extends Error {}

/** One freelancer: their account, their contract, their clients and their money. Testnet only. */
export class Freelancer {
  readonly store: Store;
  phase: "setting-up" | "ready" | "failed" = "setting-up";
  balance = 0n;
  sending = false;
  problem: string | null = null;
  private keyFile: string;
  private owner!: Keypair;
  private contract!: string;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.keyFile = join(dataDir, "testnet-account.json");
    this.store = new Store(join(dataDir, "payments.db"));
  }

  /** The first start takes about half a minute on testnet. Later starts reuse the same account. */
  async start() {
    try {
      if (existsSync(this.keyFile)) {
        this.owner = Keypair.fromSecret(JSON.parse(readFileSync(this.keyFile, "utf8")).secret);
      } else {
        this.owner = await createTestAccount();
        writeFileSync(this.keyFile, JSON.stringify({ secret: this.owner.secret() }), { mode: 0o600 });
        chmodSync(this.keyFile, 0o600);
      }
      let contract = this.store.get("contract");
      if (!contract) {
        const inbox = await deployInbox(this.owner);
        contract = inbox.contract;
        this.store.set("start_ledger", String(inbox.ledger));
        this.store.set("contract", contract);
      }
      this.contract = contract;
      await this.refreshBalance();
      this.phase = "ready";
    } catch (error) {
      this.phase = "failed";
      this.problem = "testnet did not answer. close the app and start it again.";
      console.error(error);
      return;
    }
    void this.watch();
    const unfinished = this.store.withdrawals().find(isOpen);
    if (unfinished) void this.finish(unfinished);
  }

  addClient(name: string, note: string, asked: bigint): ClientSummary {
    if (this.phase !== "ready") throw new UserError("your account is still being set up");
    const id = newClientId();
    this.store.addClient({ id, name, note, asked, address: clientAddress(this.contract, id), createdAt: Date.now() });
    return this.store.client(id)!;
  }

  async withdraw(amount: bigint): Promise<Withdrawal> {
    if (this.phase !== "ready") throw new UserError("your account is still being set up");
    if (this.sending) throw new UserError("a transfer is already on its way");
    if (amount < MIN_WITHDRAWAL) throw new UserError("the test bank needs at least $1.00");
    if (amount > MAX_WITHDRAWAL) throw new UserError("the test bank takes $10.00 at most");
    this.sending = true;
    try {
      await this.refreshBalance();
      if (amount > this.balance) throw new UserError("that is more than your balance");
      const withdrawal = await startWithdrawal(this.store, this.owner, amount);
      void this.finish(withdrawal);
      return withdrawal;
    } catch (error) {
      this.sending = false;
      throw error;
    }
  }

  private async finish(withdrawal: Withdrawal) {
    this.sending = true;
    let current = withdrawal;
    // Every step is saved, so trying again after a dropped connection carries on from where it stopped.
    for (let tries = 0; isOpen(current) && tries < 10; tries++) {
      try {
        current = await finishWithdrawal(this.store, this.owner, this.contract, current);
      } catch (error) {
        console.error("bank transfer will be tried again:", (error as Error).message);
        current = this.store.withdrawals().find((w) => w.id === current.id) ?? current;
        await sleep(3_000);
      }
    }
    await this.refreshBalance().catch(() => {});
    this.sending = false;
  }

  /** Money in the contract, plus anything taken out that has not reached the bank yet. */
  private async refreshBalance() {
    const [inContract, onTheWay] = await Promise.all([usdcBalance(this.contract), accountUsdc(this.owner.publicKey())]);
    this.balance = inContract + onTheWay;
  }

  private async watch() {
    for (;;) {
      try {
        const found = await readNewPayments(this.store, this.contract);
        if (found.length || this.sending) await this.refreshBalance();
        this.problem = null;
      } catch (error) {
        const message = String((error as Error).message ?? error);
        if (/ledger range|startLedger/i.test(message)) await this.skipToOldest().catch(() => {});
        this.problem = "testnet is not answering. new payments may show up late.";
        console.error("reading payments:", message);
      }
      await sleep(3_000);
    }
  }

  /** If the app was closed for over a week, the public server no longer has the place we stopped at. */
  private async skipToOldest() {
    this.store.set("cursor", "");
    this.store.set("start_ledger", String((await oldestLedger()) + 10));
    await this.refreshBalance();
  }
}
