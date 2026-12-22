import { latestLedger, readPayments } from "./stellar.ts";
import type { Payment, Store } from "./store.ts";

/** Reads everything new since last time and saves it. Returns only the new payments. */
export async function readNewPayments(store: Store, contract: string): Promise<Payment[]> {
  const found: Payment[] = [];
  let full = true;
  while (full) {
    const cursor = store.get("cursor");
    const startLedger = Number(store.get("start_ledger") ?? (await latestLedger()));
    const page = await readPayments(contract, cursor ? { cursor } : { startLedger });
    store.savePayments(page.payments, page.cursor);
    found.push(...page.payments);
    full = page.full;
  }
  return found;
}

/** A random id, so an address says nothing about how many clients there are. */
export function newClientId(): string {
  const [id] = crypto.getRandomValues(new BigUint64Array(1));
  return id!.toString();
}
