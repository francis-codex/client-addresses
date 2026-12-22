import { readFileSync } from "node:fs";
import {
  Address, Asset, Contract, Horizon, Keypair, Networks, Operation, TransactionBuilder,
  encodeMuxedContractAddress, hash, nativeToScVal, rpc, scValToNative, type Memo, type xdr,
} from "@stellar/stellar-sdk";
import { parseAmount } from "./money.ts";
import type { Payment } from "./store.ts";

export const PASSPHRASE = Networks.TESTNET;
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
export const USDC_CONTRACT = USDC.contractId(PASSPHRASE);

export const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
export const soroban = new rpc.Server("https://soroban-testnet.stellar.org");

const address = (a: string) => nativeToScVal(a, { type: "address" });
const units = (n: bigint) => nativeToScVal(n, { type: "i128" });

export type Sent = { hash: string; ledger: number; value: unknown };

/** Runs one contract operation and waits until it is final. */
async function submit(signer: Keypair, operation: xdr.Operation): Promise<Sent> {
  const account = await soroban.getAccount(signer.publicKey());
  const draft = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(operation).setTimeout(60).build();
  const tx = await soroban.prepareTransaction(draft);
  tx.sign(signer);
  const sent = await soroban.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`stellar refused the transaction: ${sent.status}`);
  const result = await soroban.pollTransaction(sent.hash, { attempts: 60 });
  if (result.status !== "SUCCESS") throw new Error(`transaction ${sent.hash} ended as ${result.status}`);
  return { hash: sent.hash, ledger: result.ledger, value: result.returnValue && scValToNative(result.returnValue) };
}

/** Builds and signs a classic transaction, so its hash is known before it is sent. */
export async function signClassic(signer: Keypair, operations: xdr.Operation[], memo?: Memo) {
  const account = await horizon.loadAccount(signer.publicKey());
  const builder = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE }).setTimeout(60);
  for (const op of operations) builder.addOperation(op);
  if (memo) builder.addMemo(memo);
  const tx = builder.build();
  tx.sign(signer);
  return { tx, hash: Buffer.from(tx.hash()).toString("hex") };
}

/** A new testnet account with free test XLM that can hold USDC. */
export async function createTestAccount(usdc?: string): Promise<Keypair> {
  const keys = Keypair.random();
  const response = await fetch(`https://friendbot.stellar.org?addr=${keys.publicKey()}`);
  if (!response.ok) throw new Error(`the testnet faucet answered ${response.status}`);
  const operations = [Operation.changeTrust({ asset: USDC })];
  if (usdc) {
    operations.push(Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(), sendMax: "1000", destination: keys.publicKey(), destAsset: USDC, destAmount: usdc, path: [],
    }));
  }
  await horizon.submitTransaction((await signClassic(keys, operations)).tx);
  return keys;
}

export async function deployInbox(owner: Keypair): Promise<Sent & { contract: string }> {
  const wasm = readFileSync(new URL("../contracts/inbox.wasm", import.meta.url));
  await submit(owner, Operation.uploadContractWasm({ wasm }));
  const deployed = await submit(owner, Operation.createCustomContract({
    address: new Address(owner.publicKey()), wasmHash: hash(wasm), constructorArgs: [address(owner.publicKey())],
  }));
  return { ...deployed, contract: String(deployed.value) };
}

/** The same contract, with a different client id baked into the address. */
export const clientAddress = (contract: string, clientId: string) => encodeMuxedContractAddress(contract, clientId);

export const payClient = (payer: Keypair, to: string, amount: bigint) =>
  submit(payer, new Contract(USDC_CONTRACT).call("transfer", address(payer.publicKey()), address(to), units(amount)));

export const collect = (owner: Keypair, contract: string, amount: bigint) =>
  submit(owner, new Contract(contract).call("payout", address(USDC_CONTRACT), address(owner.publicKey()), units(amount)));

export async function usdcBalance(contract: string): Promise<bigint> {
  const entry = await soroban.getSACBalance(contract, USDC, PASSPHRASE);
  return BigInt(entry.balanceEntry?.amount ?? "0");
}

/** USDC sitting in a normal account, on its way to the bank. */
export async function accountUsdc(publicKey: string): Promise<bigint> {
  const { balances } = await horizon.loadAccount(publicKey);
  const line = balances.find((b) => "asset_issuer" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer);
  return parseAmount(line?.balance ?? "0");
}

export const latestLedger = async () => (await soroban.getLatestLedger()).sequence;

/** Reads USDC payments into the contract, from the last saved place or from a ledger. */
export async function readPayments(contract: string, from: { cursor: string } | { startLedger: number }) {
  const filters: rpc.Api.EventFilter[] = [{
    type: "contract",
    contractIds: [USDC_CONTRACT],
    topics: [[nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"), "*", address(contract).toXDR("base64"), "*"]],
  }];
  const page = await soroban.getEvents({ filters, limit: 100, ...from });
  const payments = page.events.map((event): Payment => {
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
  return { payments, cursor: page.cursor, full: page.events.length === 100 };
}
