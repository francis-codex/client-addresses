import { Keypair, Memo, Operation, WebAuth, StellarToml } from "@stellar/stellar-sdk";
import { formatAmount, parseAmount } from "./money.ts";
import { PASSPHRASE, USDC, accountUsdc, collect, horizon, signClassic } from "./stellar.ts";
import type { Store, Withdrawal } from "./store.ts";

// Stellar's public test bank service. It follows the same standards (SEP-10
// login, SEP-24 withdrawals) as services that pay out to real banks.
const DOMAIN = "testanchor.stellar.org";
const TEST_BANK_FORM = "https://anchor-reference-server-testanchor.stellar.org";

export const TEST_BANK = { bank: "test bank", account: "123456789", name: "codex" };
export const MIN_WITHDRAWAL = parseAmount("1");
export const MAX_WITHDRAWAL = parseAmount("10");
/** The test bank keeps 10%. Used for the estimate on screen; the real fee is saved once it finishes. */
export const estimateFee = (amount: bigint) => amount / 10n;

type AnchorTransaction = {
  status: string; amount_in?: string; amount_out?: string; fee_details?: { total?: string };
  withdraw_anchor_account?: string; withdraw_memo?: string; withdraw_memo_type?: string;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`the bank service answered ${response.status}: ${body.slice(0, 200)}`);
  return (body ? JSON.parse(body) : {}) as T;
}

const json = (token: string | null, body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
});

async function login(owner: Keypair) {
  const toml = await StellarToml.Resolver.resolve(DOMAIN);
  const auth = toml.WEB_AUTH_ENDPOINT, transfer = toml.TRANSFER_SERVER_SEP0024, signingKey = toml.SIGNING_KEY;
  if (!auth || !transfer || !signingKey) throw new Error("the bank service is missing its public settings");
  const query = new URLSearchParams({ account: owner.publicKey(), home_domain: DOMAIN });
  const challenge = await request<{ transaction: string }>(`${auth}?${query}`);
  // Never sign what a server hands us without checking that it is a real login challenge.
  const { tx } = WebAuth.readChallengeTx(challenge.transaction, signingKey, PASSPHRASE, DOMAIN, new URL(auth).host);
  tx.sign(owner);
  const { token } = await request<{ token: string }>(auth, json(null, { transaction: tx.toXDR() }));
  return { token, transfer };
}

/** The bank form a person would fill in. Our own screen asks instead, so we send the answers. */
async function fillBankForm(formUrl: string, amount: string) {
  const formToken = new URL(formUrl).searchParams.get("token");
  const { sessionId } = await request<{ sessionId: string }>(`${TEST_BANK_FORM}/start`, json(formToken, {}));
  await request(`${TEST_BANK_FORM}/submit`, json(sessionId, {
    amount, name: TEST_BANK.name, surname: "test", email: "test@example.com", bank: TEST_BANK.bank, account: TEST_BANK.account,
  }));
}

function memoFrom(t: AnchorTransaction): Memo {
  const value = t.withdraw_memo;
  if (!value) throw new Error("the bank service gave no memo, so the money could not be matched");
  if (t.withdraw_memo_type === "id") return Memo.id(value);
  if (t.withdraw_memo_type === "hash") return Memo.hash(Buffer.from(value, "base64"));
  return Memo.text(value);
}

async function landed(hash: string): Promise<boolean> {
  try {
    return (await horizon.transactions().transaction(hash).call()).successful;
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status === 404) return false;
    throw error;
  }
}

export async function startWithdrawal(store: Store, owner: Keypair, amount: bigint): Promise<Withdrawal> {
  const { token, transfer } = await login(owner);
  const started = await request<{ id: string; url: string }>(`${transfer}/transactions/withdraw/interactive`, json(token, {
    asset_code: USDC.code, asset_issuer: USDC.issuer, amount: formatAmount(amount), account: owner.publicKey(), lang: "en",
  }));
  await fillBankForm(started.url, formatAmount(amount));
  const withdrawal: Withdrawal = {
    id: started.id, amount, step: "started", collectTx: null, sendTx: null, received: null, fee: null, createdAt: Date.now(),
  };
  store.saveWithdrawal(withdrawal);
  return withdrawal;
}

/** Moves a withdrawal forward and saves every step. Safe to call again after a crash. */
export async function finishWithdrawal(
  store: Store, owner: Keypair, contract: string, withdrawal: Withdrawal, timeoutMs = 90_000,
): Promise<Withdrawal> {
  let w = withdrawal;
  const save = (change: Partial<Withdrawal>) => store.saveWithdrawal((w = { ...w, ...change }));
  const { token, transfer } = await login(owner);
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const { transaction: t } = await request<{ transaction: AnchorTransaction }>(
      `${transfer}/transaction?id=${encodeURIComponent(w.id)}`, { headers: { authorization: `Bearer ${token}` } });

    if (t.status === "completed") {
      save({ step: "completed", received: t.amount_out ?? null, fee: t.fee_details?.total ?? null });
      return w;
    }
    if (["error", "refunded", "expired", "no_market", "too_small", "too_large"].includes(t.status)) {
      save({ step: "failed" });
      return w;
    }
    if (t.status === "pending_user_transfer_start") {
      if (w.step === "started") {
        // If we crashed right after collecting, the money is already here. Only take what is missing.
        const missing = w.amount - (await accountUsdc(owner.publicKey()));
        const collected = missing > 0n ? await collect(owner, contract, missing) : null;
        save({ step: "collected", collectTx: collected?.hash ?? null });
      }
      if (w.step === "collected") await sendToBank(owner, t, w, save);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return w;
}

async function sendToBank(owner: Keypair, t: AnchorTransaction, w: Withdrawal, save: (c: Partial<Withdrawal>) => void) {
  // The hash is saved before sending. If we crashed in between, look for it before trying again.
  if (w.sendTx && (await landed(w.sendTx))) return save({ step: "sent" });
  if (!t.withdraw_anchor_account) throw new Error("the bank service gave no account to pay");
  const payment = Operation.payment({ destination: t.withdraw_anchor_account, asset: USDC, amount: formatAmount(w.amount) });
  const { tx, hash } = await signClassic(owner, [payment], memoFrom(t));
  save({ sendTx: hash });
  await horizon.submitTransaction(tx);
  save({ step: "sent" });
}
