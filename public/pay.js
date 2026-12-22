import { esc, icon, line, picture, post, receipt, say, usd, when } from "/shared.js";

const TESTNET = "Test SDF Network ; September 2015";
const varial = window.freighterApi; // the wallet kit still uses its old name in the browser
const app = document.getElementById("app");
const api = `/api/pay/${location.pathname.split("/")[2]}`;
// varial can say this on test net when there is plenty of XLM
const WARNING = `<br>if it warns about a low balance, press "got it" and carry on.`;
let request = null;
let busy = null; // { button, note } while something is happening
let shown = "";

const top = `<div class="r sb"><span class="r n" style="gap:10px">${picture("/logo.png", "", 32)}seedless</span><span class="tag">testnet</span></div>`;

const message = (title, detail) => `${top}<div class="g"></div><div class="ctr" style="font-size:22px;font-weight:600">${title}</div>
  <div class="ctr c" style="margin-top:8px">${esc(detail)}</div><div class="g"></div>`;

function ask() {
  const r = request;
  const doing = busy ?? (r.paying ? { button: "paying", note: "a payment is on its way." } : null);
  return `${top}<div class="g" style="min-height:20px"></div><div class="ctr k">${esc(r.to)} is asking for</div>
    <h1 class="big" style="margin:0;padding:8px 0 28px">${usd(r.left)}</h1>
    <div class="box">${line("to", r.to)}${line("from", r.name)}${r.note ? line("for", r.note) : ""}
      ${Number(r.received) ? line("already paid", usd(r.received)) : ""}
      <div class="r sb"><span class="k">pay with</span><span class="r n" style="gap:8px">${picture("/usdc.png", "", 24)}USDC</span></div></div>
    <div class="g"></div><div class="ctr c" style="margin:16px 0" aria-live="polite">${doing ? doing.note : `no memo needed. ${esc(r.to)} will know it's you.`}</div>
    ${doing ? `<button class="cta" disabled>${doing.button}</button>`
      : `<button class="cta" data-do="wallet">connect to pay</button><button class="cta two" data-do="test">pay with test money</button>`}`;
}

const paid = () => `${top}<div class="g"></div><div class="tick">${icon("check", 34)}</div>
  <h1 class="big" style="margin:0;font-size:40px;padding:20px 0 4px">${usd(request.received)}</h1><div class="ctr k" style="margin-bottom:28px">paid to ${esc(request.to)}</div>
  <div class="box">${line("from", request.name)}${request.note ? line("for", request.note) : ""}${line("date", when(request.last.paidAt))}</div>
  <div class="g"></div><a class="cta two" href="${receipt(request.last.tx)}" target="_blank" rel="noopener">${icon("ext")}view receipt</a>`;

function draw() {
  const next = !request ? message("opening", "one moment.") : request.error ? message("link not found", request.error) : request.paid ? paid() : ask();
  if (next !== shown) app.innerHTML = shown = next;
}

const show = (button, note) => { busy = { button, note }; say(""); draw(); };

/** Asks the wallet, and turns its errors into something a person can act on. */
async function wallet(call) {
  const answer = await call;
  if (!answer.error) return answer;
  const why = String(answer.error.message ?? answer.error);
  throw new Error(/declin|reject|denied/i.test(why) ? "you said no in varial. nothing was paid." : `varial said: ${why}`);
}

const actions = {
  async wallet() {
    show("connecting", "approve the connection in varial.");
    if (!(await varial.isConnected()).isConnected) {
      throw new Error("varial is not in this browser. get it at varialwallet.com, or pay with test money.");
    }
    const { address } = await wallet(varial.requestAccess());
    if ((await wallet(varial.getNetworkDetails())).networkPassphrase !== TESTNET) {
      throw new Error("switch varial to test net, then try again.");
    }
    const sign = async (next, note) => {
      show("approve in varial", note);
      const { signedTxXdr } = await wallet(varial.signTransaction(next.xdr, { networkPassphrase: TESTNET, address }));
      show("sending", "this takes a few seconds.");
      return post(`${api}/signed`, { xdr: signedTxXdr });
    };
    let next = await post(`${api}/wallet`, { address });
    if (next.kind === "test-usdc") {
      await sign(next, `1 of 2: free test USDC for your wallet.${WARNING}`);
      next = await post(`${api}/wallet`, { address });
      if (next.kind === "test-usdc") throw new Error("your test USDC has not arrived yet. try again in a moment.");
      request = await sign(next, `2 of 2: the payment.${WARNING}`);
    } else {
      request = await sign(next, `this is the payment.${WARNING}`);
    }
  },
  async test() {
    show("paying", "a new test account is paying. this takes about 20 seconds.");
    request = await post(`${api}/test-money`, {});
  },
};

app.addEventListener("click", async ({ target }) => {
  const button = target.closest("[data-do]");
  if (!button || busy) return;
  try {
    await actions[button.dataset.do]();
  } catch (error) {
    say(error.message);
  }
  busy = null;
  draw();
});

document.body.className = localStorage.getItem("theme") === "l" ? "l" : "d";
draw();
for (;;) {
  if (!busy) {
    try {
      const latest = await (await fetch(api)).json();
      if (!busy) request = latest;
      draw();
    } catch { say("this page is not answering. try again in a moment."); }
  }
  await new Promise((resolve) => setTimeout(resolve, 3_000));
}
