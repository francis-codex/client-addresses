import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Freelancer } from "../src/freelancer.ts";
import { parseAmount } from "../src/money.ts";
import { createApp } from "../src/server.ts";

const freelancer = new Freelancer(mkdtempSync(join(tmpdir(), "client-addresses-")));
Object.assign(freelancer, { phase: "ready", contract: "CD5HYVTB56GPK2TY4P7LI37JIXKSIOR5CWCE7NQSRVO6SZPFXZZPYSTM" });
const server = createApp(freelancer);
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

test("the page is told the balance, never the key", async () => {
  const { body } = await call("GET", "/api/state");
  assert.equal(body.balance, "50.00");
  assert.equal(body.bank.amount, "10.00");
  assert.equal(body.bank.capped, true);
  assert.doesNotMatch(JSON.stringify(body), /secret|"S[A-Z2-7]{55}"/);
  assert.equal((await call("GET", "/../data/testnet-account.json")).status, 404);
});
