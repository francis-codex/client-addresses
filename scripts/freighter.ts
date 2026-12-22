// A one-page test: can a real Varial (formerly Freighter) wallet pay a client address?
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { formatAmount, parseAmount } from "../src/money.ts";
import { clientAddress, createFeePayer, createTestAccount, deployInbox, sendSigned, unsignedPayment, unsignedTestUsdc } from "../src/stellar.ts";
import { Store } from "../src/store.ts";
import { newClientId, readNewPayments } from "../src/watcher.ts";

const PORT = 4100;
const wallet = readFileSync(fileURLToPath(import.meta.resolve("@stellar/varial-sdk")).replace(/[^/]+$/, "index.min.js"));

console.log("setting up a test freelancer on testnet...");
const { contract, ledger } = await deployInbox(await createTestAccount());
const feePayer = await createFeePayer();
const store = new Store(":memory:");
store.set("start_ledger", String(ledger));
const id = newClientId();
const client = { id, name: "harbor film", note: "", asked: parseAmount("3"), address: clientAddress(contract, id), createdAt: Date.now() };
store.addClient(client);

const page = `<!doctype html><meta charset=utf-8><title>wallet check</title>
<style>body{font:16px system-ui;max-width:560px;margin:80px auto;padding:0 20px}button{font:inherit;padding:12px 20px}p{overflow-wrap:anywhere}</style>
<h1>pay harbor film's address 3 test USDC</h1><p>${client.address}</p>
<button id=go>connect varial and pay</button><p id=log role=status></p>
<script src=/wallet.js></script><script>
const say = (t) => { log.textContent = t };
const post = async (path, body) => { const r = await fetch(path, { method: "POST", body: JSON.stringify(body) }); const d = await r.json(); if (!r.ok) throw Error(d.error); return d };
const sign = async (xdr, address) => { const r = await freighterApi.signTransaction(xdr, { networkPassphrase: "Test SDF Network ; September 2015", address }); if (r.error) throw Error(r.error.message); return r.signedTxXdr };
go.onclick = async () => { go.disabled = true; try {
  if (!(await freighterApi.isConnected()).isConnected) throw Error("varial (formerly freighter) is not installed in this browser. get it at varialwallet.com");
  const { address, error } = await freighterApi.requestAccess(); if (error) throw Error(error.message);
  say("1 of 2: sign to get free test USDC"); await post("/send", { xdr: await sign((await post("/fund", { address })).xdr, address) });
  say("2 of 2: sign the payment"); const paid = await post("/send", { xdr: await sign((await post("/pay", { address })).xdr, address) });
  say("sent, matching it to a client..."); const m = await post("/match", { hash: paid.hash });
  say("matched: " + m.name + " is " + m.status + ", got " + m.received + ". tx " + paid.hash);
} catch (e) { say("failed: " + e.message) } go.disabled = false };
</script>`;

const actions: Record<string, (body: Record<string, string>) => Promise<unknown>> = {
  "/fund": async ({ address }) => ({ xdr: await unsignedTestUsdc(feePayer, address!, "3") }),
  "/pay": async ({ address }) => ({ xdr: await unsignedPayment(feePayer, address!, client.address, client.asked) }),
  "/send": async ({ xdr }) => ({ hash: (await sendSigned(xdr!)).hash }),
  "/match": async ({ hash }) => {
    for (let i = 0; i < 20; i++) {
      await readNewPayments(store, contract);
      const payment = store.payments().find((p) => p.tx === hash);
      const match = payment?.clientId ? store.client(payment.clientId) : null;
      if (match) {
        console.log(`pass  a wallet paid ${match.name}, marked ${match.status}  https://stellar.expert/explorer/testnet/tx/${hash}`);
        return { name: match.name, status: match.status, received: formatAmount(match.received) };
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error("the payment was sent but not matched");
  },
};

createServer(async (req, res) => {
  const action = req.method === "POST" ? actions[req.url ?? ""] : undefined;
  if (!action) {
    const script = req.url === "/wallet.js";
    return res.writeHead(200, { "content-type": script ? "text/javascript" : "text/html" }).end(script ? wallet : page);
  }
  try {
    let body = "";
    for await (const chunk of req) body += chunk;
    const result = await action(JSON.parse(body));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
  } catch (error) {
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: (error as Error).message }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`open http://localhost:${PORT}`));
