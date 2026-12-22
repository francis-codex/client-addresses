// Proves the engine on Stellar testnet, end to end. Needs no keys and no money.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishWithdrawal, startWithdrawal } from "../src/bank.ts";
import { formatAmount, parseAmount } from "../src/money.ts";
import { clientAddress, collect, createTestAccount, deployInbox, feePaid, payClient, usdcBalance } from "../src/stellar.ts";
import { Store } from "../src/store.ts";
import { newClientId, readNewPayments } from "../src/watcher.ts";

const began = Date.now();
const link = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const pass = (text: string) => console.log(`pass ${String(Math.round((Date.now() - began) / 1000)).padStart(3)}s  ${text}`);
const newPath = () => join(mkdtempSync(join(tmpdir(), "client-addresses-")), "check.db");

function addClient(store: Store, contract: string, name: string, asked: string) {
  const id = newClientId();
  const client = { id, name, note: "", asked: parseAmount(asked), address: clientAddress(contract, id), createdAt: Date.now() };
  store.addClient(client);
  return client;
}

async function waitForPayments(store: Store, contract: string, count: number) {
  const deadline = Date.now() + 30_000;
  while (store.payments().length < count && Date.now() < deadline) {
    await readNewPayments(store, contract);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function checkPayments() {
  const people = [
    { name: "lumen studio", asked: "3", pays: "3", expect: "paid" },
    { name: "northwind", asked: "3", pays: "2", expect: "short" },
    { name: "kite labs", asked: "2", pays: "3", expect: "extra" },
  ];
  const [owner, ...payers] = await Promise.all([createTestAccount(), ...people.map(() => createTestAccount("3"))]);
  const { contract, ledger } = await deployInbox(owner);
  pass(`contract is live: ${contract}`);

  const path = newPath();
  let store = new Store(path);
  store.set("start_ledger", String(ledger));
  const clients = people.map((p) => addClient(store, contract, p.name, p.asked));
  const paid = await Promise.all(people.map((p, i) => payClient(payers[i]!, clients[i]!.address, parseAmount(p.pays))));
  await waitForPayments(store, contract, people.length);
  people.forEach((p, i) => {
    const c = store.client(clients[i]!.id)!;
    assert.equal(formatAmount(c.received), formatAmount(parseAmount(p.pays)));
    assert.equal(c.status, p.expect);
    pass(`${p.name}: asked ${p.asked}, got ${p.pays}, marked ${c.status}  ${link(paid[i]!.hash)}`);
  });

  const fees = await Promise.all(paid.map((p) => feePaid(p.hash)));
  assert.ok(Math.max(...fees) < 0.01, `a client paid ${Math.max(...fees)} XLM in fees`);
  pass(`no client paid more than ${Math.max(...fees)} XLM in fees, the first one included`);

  store.close();
  store = new Store(path);
  store.set("cursor", "");
  await readNewPayments(store, contract);
  assert.equal(store.payments().length, people.length);
  pass("after a restart and a full re-read, every payment is still counted once");

  await assert.rejects(collect(payers[0]!, contract, 1n));
  assert.equal(await usdcBalance(contract), parseAmount("8"));
  pass("a client cannot take money out");
  store.close();
}

async function checkBank() {
  const [owner, payer] = await Promise.all([createTestAccount(), createTestAccount("8")]);
  const { contract, ledger } = await deployInbox(owner);
  const store = new Store(newPath());
  store.set("start_ledger", String(ledger));
  const client = addClient(store, contract, "harbor film", "8");
  const [started] = await Promise.all([startWithdrawal(store, owner, client.asked), payClient(payer, client.address, client.asked)]);
  const done = await finishWithdrawal(store, owner, contract, started);
  assert.equal(done.step, "completed");
  assert.equal(parseAmount(done.received!) + parseAmount(done.fee!), client.asked);
  assert.equal(await usdcBalance(contract), 0n);
  pass(`8 USDC to the test bank: ${done.received} paid out, ${done.fee} fee  ${link(done.sendTx!)}`);
  store.close();
}

await Promise.all([checkPayments(), checkBank()]);
console.log("all checks passed");
