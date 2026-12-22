import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatAmount, parseAmount } from "../src/money.ts";
import { Store, type Payment } from "../src/store.ts";

const usdc = parseAmount;
const file = () => join(mkdtempSync(join(tmpdir(), "client-addresses-")), "test.db");
const client = (id: string, asked: string) =>
  ({ id, name: id, note: "", asked: usdc(asked), address: `W${id}`, createdAt: 1 });
const payment = (eventId: string, clientId: string | null, amount: string): Payment =>
  ({ eventId, clientId, from: "G", amount: usdc(amount), tx: "t", paidAt: 1 });

test("amounts survive a round trip without rounding", () => {
  for (const s of ["0.0000001", "3.00", "10.50", "999999999999.9999999"]) assert.equal(formatAmount(usdc(s)), s);
  for (const s of ["", "-1", "1.", "1e3", "0.00000001", "abc"]) assert.throws(() => usdc(s));
});

test("each client is marked waiting, paid, short or extra", () => {
  const store = new Store(file());
  for (const id of ["waiting", "paid", "short", "extra"]) store.addClient(client(id, "3"));
  store.savePayments([payment("1", "paid", "3"), payment("2", "short", "2.5"), payment("3", "extra", "4")], "c1");
  for (const c of store.clients()) assert.equal(c.status, c.name);
  assert.equal(formatAmount(store.client("short")!.difference), "-0.50");
});

test("two part payments add up to paid", () => {
  const store = new Store(file());
  store.addClient(client("a", "3"));
  store.savePayments([payment("1", "a", "1"), payment("2", "a", "2")], "c1");
  assert.equal(store.client("a")!.status, "paid");
});

test("seeing the same payment twice, even after a restart, counts it once", () => {
  const path = file();
  const first = new Store(path);
  first.addClient(client("a", "3"));
  first.savePayments([payment("1", "a", "3")], "c1");
  first.close();
  const second = new Store(path);
  second.savePayments([payment("1", "a", "3")], "c2");
  assert.equal(second.client("a")!.received, usdc("3"));
  assert.equal(second.get("cursor"), "c2");
});

test("money sent without a client id is kept, and given to nobody", () => {
  const store = new Store(file());
  store.addClient(client("a", "3"));
  store.savePayments([payment("1", null, "3")], "c1");
  assert.equal(store.client("a")!.status, "waiting");
  assert.equal(store.payments().length, 1);
});
