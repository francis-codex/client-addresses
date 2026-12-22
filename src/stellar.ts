import { readFileSync } from "node:fs";
import {
  Address, Asset, Contract, Horizon, Keypair, Networks, Operation, TransactionBuilder,
  StrKey, encodeMuxedContractAddress, hash, nativeToScVal, rpc, scValToNative, type Memo, type Transaction, type xdr,
} from "@stellar/stellar-sdk";
import { parseAmount } from "./money.ts";
import type { Payment } from "./store.ts";

export const PASSPHRASE = Networks.TESTNET;
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
export const USDC_CONTRACT = USDC.contractId(PASSPHRASE);

const SIGNING_TIME = 600; // seconds a person has to approve in their wallet

export const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
export const soroban = new rpc.Server("https://soroban-testnet.stellar.org");

const address = (a: string) => nativeToScVal(a, { type: "address" });
const units = (n: bigint) => nativeToScVal(n, { type: "i128" });

export type Sent = { hash: string; ledger: number; value: unknown };

/** Reading is safe to repeat, so a dropped connection gets another go. Sending never does. */
export async function read<T>(ask: () => Promise<T>): Promise<T> {
  for (let left = 2; ; left--) {
    try { return await ask(); } catch (error) {
      if (left === 0 || isMissing(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

const isMissing = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404;

async function prepare(from: string, operation: xdr.Operation): Promise<Transaction> {
  const account = await read(() => soroban.getAccount(from));
  const draft = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(operation).setTimeout(SIGNING_TIME).build();
  return read(() => soroban.prepareTransaction(draft));
}

async function send(tx: Transaction): Promise<Sent> {
  const sent = await soroban.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`stellar refused the transaction: ${sent.status}`);
  const result = await soroban.pollTransaction(sent.hash, { attempts: 60 });
  if (result.status !== "SUCCESS") throw new Error(`transaction ${sent.hash} ended as ${result.status}`);
  return { hash: sent.hash, ledger: result.ledger, value: result.returnValue && scValToNative(result.returnValue) };
}

/** Runs one contract operation and waits until it is final. */
async function submit(signer: Keypair, operation: xdr.Operation): Promise<Sent> {
  const tx = await prepare(signer.publicKey(), operation);
  tx.sign(signer);
  return send(tx);
}

async function buildClassic(from: string, operations: xdr.Operation[], memo?: Memo): Promise<Transaction> {
  const account = await read(() => horizon.loadAccount(from));
  const builder = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE }).setTimeout(SIGNING_TIME);
  for (const op of operations) builder.addOperation(op);
  if (memo) builder.addMemo(memo);
  return builder.build();
}

/** Builds and signs a classic transaction, so its hash is known before it is sent. */
export async function signClassic(signer: Keypair, operations: xdr.Operation[], memo?: Memo) {
  const tx = await buildClassic(signer.publicKey(), operations, memo);
  tx.sign(signer);
  return { tx, hash: Buffer.from(tx.hash()).toString("hex") };
}

async function faucet(publicKey: string) {
  const response = await fetch(`https://friendbot.stellar.org?addr=${publicKey}`);
  if (!response.ok) throw new Error(`the testnet faucet answered ${response.status}`);
}

/** Lets an account hold USDC, and optionally buys it some with free test XLM. */
const usdcSetup = (publicKey: string, usdc?: string) => [
  Operation.changeTrust({ asset: USDC, source: publicKey }),
  ...(usdc ? [Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(), sendMax: "1000", destination: publicKey, destAsset: USDC, destAmount: usdc, path: [],
    source: publicKey,
  })] : []),
];

/** A new testnet account with free test XLM that can hold USDC. */
export async function createTestAccount(usdc?: string): Promise<Keypair> {
  const keys = Keypair.random();
  await faucet(keys.publicKey());
  await horizon.submitTransaction((await signClassic(keys, usdcSetup(keys.publicKey(), usdc))).tx);
  return keys;
}

/** A testnet account that pays network fees for a client, so their wallet never needs XLM for them. */
export async function createFeePayer(): Promise<Keypair> {
  const keys = Keypair.random();
  await faucet(keys.publicKey());
  return keys;
}

/** Gives someone's own testnet wallet free XLM if it is new. Returns the USDC setup, with the fee covered, for them to sign. */
export async function unsignedTestUsdc(feePayer: Keypair, publicKey: string, usdc: string): Promise<string> {
  await read(() => horizon.loadAccount(publicKey)).catch((error) => { if (isMissing(error)) return faucet(publicKey); throw error; });
  return (await signClassic(feePayer, usdcSetup(publicKey, usdc))).tx.toXDR();
}

export async function deployInbox(owner: Keypair): Promise<Sent & { contract: string }> {
  const wasm = readFileSync(new URL("../contracts/inbox.wasm", import.meta.url));
  await submit(owner, Operation.uploadContractWasm({ wasm }));
  const deployed = await submit(owner, Operation.createCustomContract({
    address: new Address(owner.publicKey()), wasmHash: hash(wasm), constructorArgs: [address(owner.publicKey())],
  }));
  const contract = String(deployed.value);
  // The first transfer into a contract pays to open its USDC balance. An empty one from
  // the owner covers that here, so it never lands on the first client.
  const opened = await submit(owner, transfer(owner.publicKey(), contract, 0n));
  return { ...opened, contract };
}

/** The same contract, with a different client id baked into the address. */
export const clientAddress = (contract: string, clientId: string) => encodeMuxedContractAddress(contract, clientId);

const transfer = (from: string, to: string, amount: bigint) =>
  Operation.invokeContractFunction({
    contract: USDC_CONTRACT, function: "transfer", args: [address(from), address(to), units(amount)], source: from,
  });

export const payClient = (payer: Keypair, to: string, amount: bigint) => submit(payer, transfer(payer.publicKey(), to, amount));

/** The same payment for the client's own wallet to sign. The fee is already covered, so they only spend USDC. */
export async function unsignedPayment(feePayer: Keypair, from: string, to: string, amount: bigint): Promise<string> {
  const tx = await prepare(feePayer.publicKey(), transfer(from, to, amount));
  tx.sign(feePayer);
  return tx.toXDR();
}

/** Signing does not change this, so it tells us if a wallet sent back the same transaction we gave it. */
export const transactionHash = (envelope: string) => Buffer.from(TransactionBuilder.fromXDR(envelope, PASSPHRASE).hash()).toString("hex");

export const isWalletAddress = (value: string) => StrKey.isValidEd25519PublicKey(value);

/** Someone else's USDC, or nothing if their account does not exist yet. */
export const walletUsdc = (publicKey: string) =>
  accountUsdc(publicKey).catch((error) => { if (isMissing(error)) return 0n; throw error; });

export const sendSigned = (signedXdr: string) => send(TransactionBuilder.fromXDR(signedXdr, PASSPHRASE) as Transaction);

export const collect = (owner: Keypair, contract: string, amount: bigint) =>
  submit(owner, new Contract(contract).call("payout", address(USDC_CONTRACT), address(owner.publicKey()), units(amount)));

export async function usdcBalance(contract: string): Promise<bigint> {
  const entry = await soroban.getSACBalance(contract, USDC, PASSPHRASE);
  return BigInt(entry.balanceEntry?.amount ?? "0");
}

/** USDC sitting in a normal account, on its way to the bank. */
export async function accountUsdc(publicKey: string): Promise<bigint> {
  const { balances } = await read(() => horizon.loadAccount(publicKey));
  const line = balances.find((b) => "asset_issuer" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer);
  return parseAmount(line?.balance ?? "0");
}

/** What a transaction really cost its sender, in XLM. */
export async function feePaid(txHash: string): Promise<number> {
  for (let tries = 0; ; tries++) {
    try {
      return Number((await horizon.transactions().transaction(txHash).call()).fee_charged) / 1e7;
    } catch (error) {
      if (tries === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1_000)); // the public server can lag a few seconds
    }
  }
}

export const latestLedger = async () => (await soroban.getLatestLedger()).sequence;

/** The oldest ledger the public server still has events for. */
export const oldestLedger = async () => (await soroban.getHealth()).oldestLedger;

/** Reads USDC payments into the contract, from the last saved place or from a ledger. */
export async function readPayments(contract: string, from: { cursor: string } | { startLedger: number }) {
  const filters: rpc.Api.EventFilter[] = [{
    type: "contract",
    contractIds: [USDC_CONTRACT],
    topics: [[nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"), "*", address(contract).toXDR("base64"), "*"]],
  }];
  const page = await soroban.getEvents({ filters, limit: 100, ...from });
  const all = page.events.map((event): Payment => {
    // Without a client id the value is a plain number. With one it is { amount, to_muxed_id }.
    const value = scValToNative(event.value) as bigint | { amount: bigint; to_muxed_id?: unknown };
    const labelled = typeof value === "object";
    return {
      eventId: event.id,
      clientId: labelled && value.to_muxed_id != null ? String(value.to_muxed_id) : null,
      from: String(scValToNative(event.topic[1]!)),
      amount: labelled ? value.amount : value,
      tx: event.txHash,
      paidAt: Date.parse(event.ledgerClosedAt),
    };
  });
  const payments = all.filter((p) => p.amount > 0n);
  return { payments, cursor: page.cursor, full: page.events.length === 100 };
}
