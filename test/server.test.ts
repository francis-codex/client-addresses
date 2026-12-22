import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Freelancer } from "../src/freelancer.ts";
import { parseAmount } from "../src/money.ts";
import { Payments } from "../src/payments.ts";
import { createApp } from "../src/server.ts";

const freelancer = new Freelancer(mkdtempSync(join(tmpdir(), "client-addresses-")));
Object.assign(freelancer, { phase: "ready", contract: "CD5HYVTB56GPK2TY4P7LI37JIXKSIOR5CWCE7NQSRVO6SZPFXZZPYSTM" });

// A pretend testnet. A transaction is just text, "|signed" stands in for a signature.
const net = { wallet: 0n, sent: [] as string[], fail: false, feePayers: 0, paidFees: [] as unknown[] };
let made = 0;
function land(clientAddress: string, amount: bigint) {
  const client = freelancer.store.clients().find((c) => c.address === clientAddress)!;
  const tx = `tx${++made}`;
  net.sent.push(tx);
  freelancer.store.savePayments([{ eventId: tx, clientId: client.id, from: "G", amount, tx, paidAt: Date.now() + made }], tx);
  return { hash: tx, ledger: 1, value: null };
}
const pretend = {
  isWalletAddress: (a: string) => a === "GWALLET",
  walletUsdc: async () => net.wallet,
  transactionHash: (x: string) => x.split("|signed")[0]!,
  createFeePayer: async () => { if (net.fail) throw new Error("faucet is empty"); return `fees${++net.feePayers}` as never; },
  unsignedTestUsdc: async (fees: unknown, _: string, usdc: string) => (net.paidFees.push(fees), `usdc:${usdc}:${++made}`),
  unsignedPayment: async (fees: unknown, _: string, to: string, amount: bigint) => (net.paidFees.push(fees), `pay:${to}:${amount}:${++made}`),
  createTestAccount: async () => { if (net.fail) throw new Error("faucet is empty"); return {} as never; },
  payClient: async (_: unknown, to: string, amount: bigint) => { await new Promise((r) => setTimeout(r, 40)); return land(to, amount); },
  sendSigned: async (x: string) => {
    const [kind, a, b] = x.split("|signed")[0]!.split(":");
    if (kind === "usdc") { net.wallet += parseAmount(a!); return { hash: "usdc", ledger: 1, value: null }; }
    return land(a!, BigInt(b!));
  },
};
const server = createApp(freelancer, new Payments(freelancer, pretend, 1_000));
let port = 0;

before(() => new Promise<void>((done) => server.listen(0, "127.0.0.1", () => {
  port = (server.address() as AddressInfo).port;
  done();
})));
after(() => server.close());

type Reply = { status: number; body: any };
function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const own = { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" };
    const req = request({ port, host: "127.0.0.1", method, path, headers: { ...own, ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => {
        let parsed: unknown = text;
        try { parsed = JSON.parse(text); } catch { /* a page, not json */ }
        resolve({ status: res.statusCode!, body: parsed });
      });
    });
    req.on("error", reject).end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test("adding a client gives them an address of their own", async () => {
  const a = await call("POST", "/api/clients", { name: "  harbor   film ", note: "december edit", amount: "3" });
  const b = await call("POST", "/api/clients", { name: "lumen studio", amount: "4.5" });
  assert.equal(a.status, 201);
  assert.equal(a.body.name, "harbor film");
  assert.equal(a.body.asked, "3.00");
  assert.equal(a.body.status, "waiting");
  const [first, second] = [a, b].map((r) => freelancer.store.client(r.body.id)!.address);
  assert.match(first!, /^W/);
  assert.notEqual(first, second);
});

test("bad names and amounts are refused with a clear reason", async () => {
  const count = freelancer.store.clients().length;
  const bad = [
    { name: "", amount: "3" }, { name: "x".repeat(41), amount: "3" }, { amount: "3" }, { name: "a" },
    ...["0", "-1", "abc", "1e5", "0.00000001", ""].map((amount) => ({ name: "a", amount })),
    { name: "a", note: "x".repeat(61), amount: "3" },
  ];
  for (const body of bad) {
    const reply = await call("POST", "/api/clients", body);
    assert.equal(reply.status, 400, JSON.stringify(body));
    assert.ok(reply.body.error);
  }
  assert.equal(freelancer.store.clients().length, count);
});

test("a withdrawal outside the bank's limits never starts", async () => {
  freelancer.balance = parseAmount("50");
  for (const amount of ["0.5", "10.01", "0", "all"]) {
    assert.equal((await call("POST", "/api/withdrawals", { amount })).status, 400, amount);
  }
  assert.equal(freelancer.store.withdrawals().length, 0);
  assert.equal(freelancer.sending, false);
});

test("a second withdrawal is refused while one is on its way", async () => {
  freelancer.sending = true;
  const reply = await call("POST", "/api/withdrawals", { amount: "2" });
  freelancer.sending = false;
  assert.equal(reply.status, 400);
  assert.match(reply.body.error, /already on its way/);
});

test("other websites cannot read from or write to the app", async () => {
  const body = { name: "a", amount: "3" };
  const attempts = [
    call("POST", "/api/clients", body, { origin: "https://evil.example" }),
    call("POST", "/api/clients", body, { "content-type": "text/plain" }),
    call("GET", "/api/state", undefined, { host: "evil.example" }),
  ];
  for (const reply of await Promise.all(attempts)) assert.equal(reply.status, 403);
});

const newClient = async (name: string, amount: string) => (await call("POST", "/api/clients", { name, amount })).body.id as string;

test("a new wallet signs twice: free test USDC, then the payment", async () => {
  net.wallet = 0n;
  const id = await newClient("two steps", "3");
  const first = (await call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" })).body;
  assert.equal(first.kind, "test-usdc");
  const funded = await call("POST", `/api/pay/${id}/signed`, { xdr: `${first.xdr}|signed` });
  assert.equal(funded.body.paid, false);
  const second = (await call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" })).body;
  assert.equal(second.kind, "payment");
  const done = await call("POST", `/api/pay/${id}/signed`, { xdr: `${second.xdr}|signed` });
  assert.equal(done.body.paid, true);
  assert.equal(done.body.received, "3.00");
  assert.equal((await call("POST", `/api/pay/${id}/signed`, { xdr: `${second.xdr}|signed` })).status, 400);
});

test("each client has one account covering their fees, and a failed one is replaced", async () => {
  net.wallet = parseAmount("50");
  const [one, two] = [await newClient("fees one", "3"), await newClient("fees two", "3")];
  const ask = (id: string) => call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" });
  net.fail = true;
  assert.match((await ask(one)).body.error, /nothing was paid/);
  net.fail = false;
  net.paidFees = [];
  await ask(one); await ask(one); await ask(two);
  assert.equal(net.paidFees[0], net.paidFees[1]);
  assert.notEqual(net.paidFees[0], net.paidFees[2]);
});

test("a wallet with some USDC is only given what is missing", async () => {
  net.wallet = parseAmount("2");
  const id = await newClient("top up", "3");
  assert.match((await call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" })).body.xdr, /^usdc:1\.00:/);
  net.wallet = parseAmount("3");
  assert.equal((await call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" })).body.kind, "payment");
});

test("after a part payment the page asks only for the rest", async () => {
  const id = await newClient("part paid", "3");
  land(freelancer.store.client(id)!.address, parseAmount("2"));
  const { body } = await call("GET", `/api/pay/${id}`);
  assert.deepEqual([body.left, body.received, body.paid], ["1.00", "2.00", false]);
  const done = await call("POST", `/api/pay/${id}/test-money`, {});
  assert.deepEqual([done.body.left, done.body.received, done.body.paid], ["0.00", "3.00", true]);
});

test("a changed, unknown or borrowed transaction is never sent", async () => {
  net.wallet = parseAmount("50");
  const [mine, other] = [await newClient("mine", "3"), await newClient("other", "3")];
  const { xdr } = (await call("POST", `/api/pay/${mine}/wallet`, { address: "GWALLET" })).body;
  const before = net.sent.length;
  for (const [id, sent] of [[mine, xdr.replace("30000000", "1")], [mine, "junk"], [other, `${xdr}|signed`]]) {
    assert.equal((await call("POST", `/api/pay/${id}/signed`, { xdr: sent })).status, 400);
  }
  assert.equal(net.sent.length, before);
  assert.equal((await call("POST", `/api/pay/${mine}/wallet`, { address: "not a wallet" })).status, 400);
});

test("a payment prepared before someone else paid is refused", async () => {
  const id = await newClient("two tabs", "3");
  const { xdr } = (await call("POST", `/api/pay/${id}/wallet`, { address: "GWALLET" })).body;
  land(freelancer.store.client(id)!.address, parseAmount("1"));
  const before = net.sent.length;
  assert.match((await call("POST", `/api/pay/${id}/signed`, { xdr })).body.error, /amount has changed/);
  assert.equal(net.sent.length, before);
});

test("pressing pay twice pays once", async () => {
  const id = await newClient("double click", "3");
  const both = await Promise.all([1, 2].map(() => call("POST", `/api/pay/${id}/test-money`, {})));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal(freelancer.store.client(id)!.received, parseAmount("3"));
  assert.match((await call("POST", `/api/pay/${id}/test-money`, {})).body.error, /already paid/);
});

test("if testnet has no money to give, nothing is paid and they can try again", async () => {
  const id = await newClient("no faucet", "3");
  net.fail = true;
  assert.match((await call("POST", `/api/pay/${id}/test-money`, {})).body.error, /nothing was paid/);
  net.fail = false;
  assert.equal((await call("POST", `/api/pay/${id}/test-money`, {})).body.paid, true);
});

test("a client's page shows their request and nobody else's", async () => {
  const id = await newClient("private", "3");
  const { body } = await call("GET", `/api/pay/${id}`);
  assert.deepEqual(Object.keys(body).sort(), ["last", "left", "name", "note", "paid", "paying", "received", "to"]);
  assert.equal((await call("GET", "/api/pay/12345")).status, 400);
  assert.equal((await call("GET", `/pay/${id}`)).status, 200);
  assert.equal((await call("GET", "/pay/../data")).status, 404);
});

test("the page is told the balance, never the key", async () => {
  const { body } = await call("GET", "/api/state");
  assert.equal(body.balance, "50.00");
  assert.equal(body.bank.amount, "10.00");
  assert.equal(body.bank.capped, true);
  assert.doesNotMatch(JSON.stringify(body), /secret|"S[A-Z2-7]{55}"/);
  assert.equal((await call("GET", "/../data/testnet-account.json")).status, 404);
});

test("the wallet signs a real transaction that somebody else pays the fee for", async () => {
  const { Account, Keypair, TransactionBuilder } = await import("@stellar/stellar-sdk");
  const stellar = await import("../src/stellar.ts");
  const [fees, wallet] = [Keypair.random(), Keypair.random().publicKey()];
  const { loadAccount } = stellar.horizon;
  stellar.horizon.loadAccount = (async (id: string) => new Account(id, "1")) as never;
  const { getAccount, prepareTransaction } = stellar.soroban;
  stellar.soroban.getAccount = async (id: string) => new Account(id, "1");
  stellar.soroban.prepareTransaction = (async (tx: unknown) => tx) as never;
  try {
    const to = stellar.clientAddress(stellar.USDC_CONTRACT, "7");
    for (const xdr of [await stellar.unsignedTestUsdc(fees, wallet, "3"), await stellar.unsignedPayment(fees, wallet, to, 1n)]) {
      const tx = TransactionBuilder.fromXDR(xdr, stellar.PASSPHRASE) as import("@stellar/stellar-sdk").Transaction;
      assert.equal(tx.source, fees.publicKey());
      assert.ok(tx.operations.every((op) => op.source === wallet));
      assert.equal(tx.signatures.length, 1);
    }
  } finally {
    Object.assign(stellar.horizon, { loadAccount });
    Object.assign(stellar.soroban, { getAccount, prepareTransaction });
  }
});

test("a dropped connection is tried again, a missing account is not", async () => {
  const { read } = await import("../src/stellar.ts");
  let asked = 0;
  assert.equal(await read(async () => { if (++asked < 3) throw new Error("fetch failed"); return "ok"; }), "ok");
  asked = 0;
  await assert.rejects(read(async () => { asked++; throw { response: { status: 404 } }; }));
  assert.equal(asked, 1);
});
