import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { MAX_WITHDRAWAL, MIN_WITHDRAWAL, TEST_BANK, estimateFee } from "./bank.ts";
import { UserError, type Freelancer } from "./freelancer.ts";
import { formatAmount, parseAmount } from "./money.ts";
import type { Payments } from "./payments.ts";
import type { ClientSummary, Withdrawal } from "./store.ts";

const file = (name: string, type: string) => ({ type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) });
const PAY_PAGE = file("pay.html", "text/html; charset=utf-8");
const VARIAL = new URL("./index.min.js", import.meta.resolve("@stellar/varial-sdk"));
const FILES: Record<string, { type: string; body: Buffer }> = {
  "/": file("index.html", "text/html; charset=utf-8"),
  "/pay.js": file("pay.js", "text/javascript; charset=utf-8"),
  "/shared.js": file("shared.js", "text/javascript; charset=utf-8"),
  "/varial.js": { type: "text/javascript; charset=utf-8", body: readFileSync(VARIAL) },
  "/app.js": file("app.js", "text/javascript; charset=utf-8"),
  "/style.css": file("style.css", "text/css; charset=utf-8"),
  "/logo.png": file("logo.png", "image/png"),
  "/usdc.png": file("usdc.png", "image/png"),
};
const HEADERS = {
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

const clientView = (c: ClientSummary) => ({
  id: c.id, name: c.name, note: c.note, asked: formatAmount(c.asked), received: formatAmount(c.received),
  status: c.status, difference: formatAmount(c.difference < 0n ? -c.difference : c.difference), createdAt: c.createdAt,
});
const withdrawalView = (w: Withdrawal) => ({
  id: w.id, amount: formatAmount(w.amount), step: w.step, tx: w.sendTx, createdAt: w.createdAt,
  received: w.received && formatAmount(parseAmount(w.received)),
});

function stateView(f: Freelancer) {
  const next = f.balance > MAX_WITHDRAWAL ? MAX_WITHDRAWAL : f.balance;
  return {
    phase: f.phase, problem: f.problem, sending: f.sending, balance: formatAmount(f.balance),
    clients: f.store.clients().map(clientView),
    payments: f.store.payments().map((p) => ({ clientId: p.clientId, amount: formatAmount(p.amount), tx: p.tx, paidAt: p.paidAt })),
    withdrawals: f.store.withdrawals().map(withdrawalView),
    bank: {
      name: TEST_BANK.bank, account: TEST_BANK.account.slice(-4), holder: TEST_BANK.name, ready: next >= MIN_WITHDRAWAL,
      capped: f.balance > MAX_WITHDRAWAL, amount: formatAmount(next), fee: formatAmount(estimateFee(next)), get: formatAmount(next - estimateFee(next)),
    },
  };
}

function text(value: unknown, label: string, max: number, required: boolean): string {
  const clean = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (required && !clean) throw new UserError(`${label} is missing`);
  if (clean.length > max) throw new UserError(`${label} is too long, ${max} letters at most`);
  return clean;
}

function amount(value: unknown): bigint {
  let parsed = 0n;
  try { parsed = parseAmount(String(value)); } catch { /* reported below */ }
  if (parsed <= 0n) throw new UserError("enter an amount, like 3.00");
  return parsed;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new UserError("that is too much text");
  }
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed === "object") return parsed;
  } catch { /* reported below */ }
  throw new UserError("that request could not be read");
}

/** The app listens on this computer only. These checks stop other websites from using it through the browser. */
function isOurs(req: IncomingMessage): boolean {
  const host = req.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return false;
  if (req.method === "GET") return true;
  return req.headers["content-type"] === "application/json" && req.headers.origin === `http://${host}`;
}

export function createApp(freelancer: Freelancer, payments: Payments): Server {
  return createServer(async (req, res) => {
    const reply = (status: number, type: string, body: string | Buffer) =>
      void res.writeHead(status, { ...HEADERS, "content-type": type }).end(body);
    const json = (status: number, body: unknown) => reply(status, "application/json", JSON.stringify(body));

    if (!isOurs(req)) return json(403, { error: "this app only answers its own page" });
    const path = (req.url ?? "/").split("?")[0]!;
    try {
      if (req.method === "GET") {
        if (path === "/api/state") return json(200, stateView(freelancer));
        if (/^\/pay\/\d{1,20}$/.test(path)) return reply(200, PAY_PAGE.type, PAY_PAGE.body);
        const asked = path.match(/^\/api\/pay\/(\d{1,20})$/);
        if (asked) return json(200, payments.request(asked[1]!));
        const found = FILES[path];
        return found ? reply(200, found.type, found.body) : json(404, { error: "nothing here" });
      }
      if (req.method === "POST" && path === "/api/clients") {
        const body = await readJson(req);
        const client = freelancer.addClient(
          text(body.name, "the client's name", 40, true), text(body.note, "what it is for", 60, false), amount(body.amount));
        return json(201, clientView(client));
      }
      if (req.method === "POST" && path === "/api/withdrawals") {
        return json(201, withdrawalView(await freelancer.withdraw(amount((await readJson(req)).amount))));
      }
      const paying = req.method === "POST" && path.match(/^\/api\/pay\/(\d{1,20})\/(wallet|signed|test-money)$/);
      if (paying) {
        const [, id, action] = paying;
        const body = await readJson(req);
        if (action === "wallet") return json(200, await payments.forWallet(id!, String(body.address)));
        if (action === "signed") return json(200, await payments.signed(id!, String(body.xdr)));
        return json(200, await payments.withTestMoney(id!));
      }
      return json(404, { error: "nothing here" });
    } catch (error) {
      if (error instanceof UserError) return json(400, { error: error.message });
      console.error(error);
      return json(502, { error: "testnet did not answer. nothing was sent, try again." });
    }
  });
}
