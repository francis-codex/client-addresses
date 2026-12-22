const ICONS = {x:'<path d="M18 6 6 18M6 6l12 12"/>',plus:'<path d="M12 5v14M5 12h14"/>',send:'<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4z"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',check:'<path d="M20 6 9 17l-5-5"/>',copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',ext:'<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
down:'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'};

const app = document.getElementById("app");
const toast = document.getElementById("toast");
let state = null;
let shown = "";
let watching = null; // the transfer to follow until the bank confirms it

const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (amount) => `$${amount}`;
const icon = (name, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const picture = (src, alt, size) => `<img src="${src}" alt="${alt}" width="${size}" height="${size}" style="border-radius:50%">`;
const line = (key, value) => `<div class="r sb"><span class="k">${key}</span><span class="n">${esc(value)}</span></div>`;
const heading = (title) =>
  `<div class="r sb" style="padding-bottom:16px"><h1 class="pill" style="margin:0">${title}</h1><a class="ic" href="#/" aria-label="close">${icon("x")}</a></div>`;
const receipt = (tx) => `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(tx)}`;

function when(time) {
  const date = new Date(time), midnight = new Date().setHours(0, 0, 0, 0);
  const clock = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (time >= midnight) return `today, ${clock}`;
  if (time >= midnight - 86_400_000) return `yesterday, ${clock}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toLowerCase()}, ${clock}`;
}

const STATUS = {
  waiting: () => ["waiting", "m"],
  paid: () => ["paid", "ok"],
  short: (c) => [`${usd(c.difference)} short`, "w"],
  extra: (c) => [`${usd(c.difference)} extra`, "i"],
};

function clientRow(c) {
  const [label, colour] = STATUS[c.status](c);
  return `<a class="r row" href="#/link/${c.id}"><span class="av" aria-hidden="true">${esc([...c.name][0])}</span>
    <span class="col g"><span class="n">${esc(c.name)}</span><span class="c">asked ${usd(c.asked)}</span></span>
    <span class="col e"><span class="n">${usd(c.received)}</span><span class="c" style="color:var(--${colour})">${label}</span></span></a>`;
}

function home() {
  const dark = document.body.className === "d";
  return `<div class="r sb">${picture("/logo.png", "seedless", 44)}
      <button class="ic" data-do="theme" aria-label="switch to ${dark ? "light" : "dark"}">${icon(dark ? "sun" : "moon")}</button></div>
    <div class="big" style="padding:28px 0 32px">${usd(state.balance)}</div>
    <div class="r" style="margin-bottom:28px;align-items:flex-start">
      <a class="tile" href="#/new"><span>${icon("plus", 26)}</span>new client</a>
      <a class="tile" href="#/bank"><span>${icon("send", 26)}</span>to bank</a>
      <a class="tile" href="#/history"><span>${icon("clock", 26)}</span>history</a></div>
    <div class="r" style="margin-bottom:16px"><h1 class="pill" style="margin:0">clients</h1></div>
    ${state.problem ? `<div class="c" style="margin-bottom:12px">${esc(state.problem)}</div>` : ""}
    <div class="col" style="gap:8px">${state.clients.map(clientRow).join("")
      || `<div class="c" style="padding:4px">no clients yet. add one and send them their link.</div>`}</div>`;
}

const newClient = () => `${heading("new client")}
  <form data-form="client">
    <label class="lab" style="margin-top:4px" for="name">client</label><input class="f" id="name" name="name" maxlength="40" autocomplete="off" required placeholder="their name">
    <label class="lab" for="note">what for (optional)</label><input class="f" id="note" name="note" maxlength="60" autocomplete="off" placeholder="december edit">
    <label class="lab" for="amount">amount</label>
    <div class="big money" style="padding:12px 0 8px"><span>$</span><input id="amount" name="amount" inputmode="decimal" autocomplete="off" required placeholder="0.00" style="width:4ch"></div>
    <div class="r c" style="justify-content:center;gap:8px">${picture("/usdc.png", "", 20)}paid in USDC</div>
    <div class="g"></div><button class="cta">create link</button>
  </form>`;

function link(id) {
  const c = state.clients.find((client) => client.id === id);
  if (!c) return missing();
  return `${heading("their link")}<div class="g"></div>
    <div class="tick" style="background:var(--ib);color:#2FB6F5">${icon("link", 32)}</div>
    <div class="ctr" style="font-size:22px;font-weight:600;margin-top:24px;overflow-wrap:anywhere">${esc(c.name)}'s link is ready</div>
    <div class="ctr c" style="margin:8px 0 28px">anything paid here shows up under ${esc(c.name)}.</div>
    <div class="box">${line("asking for", usd(c.asked))}${c.note ? line("for", c.note) : ""}</div>
    <div class="g"></div><button class="cta" data-do="copy" data-id="${c.id}">${icon("copy")}copy link</button><a class="cta two" href="#/">done</a>`;
}

function bank() {
  const { bank: b, sending } = state;
  const going = sending ? state.withdrawals.find((w) => w.step !== "completed" && w.step !== "failed") : null;
  const notes = [
    !sending && !b.ready && "the test bank needs at least $1.00.",
    !sending && b.capped && "the test bank takes $10.00 at most. the rest stays in your balance.",
    sending ? "this can take a minute. you can close this page." : "check the name. transfers cannot be reversed.",
  ].filter(Boolean);
  const amount = going?.amount ?? b.amount;
  return `${heading("to bank")}<div class="big" style="padding:20px 0 4px">${usd(amount)}</div>
    <div class="r c" style="justify-content:center;gap:8px;margin-bottom:28px">${picture("/usdc.png", "", 20)}${amount} USDC</div>
    <div class="box">${line("bank", b.name)}${line("account", `•••• ${b.account}`)}${line("name", b.holder)}</div>
    ${sending ? "" : `<div class="box" style="margin-top:12px">${line("test bank fee", usd(b.fee))}${line("you get", usd(b.get))}</div>`}
    <div class="g"></div><div class="ctr c" style="margin:16px 0">${notes.join("<br>")}</div>
    <button class="cta" data-do="withdraw" ${sending || !b.ready ? "disabled" : ""}>${sending ? "sending" : "confirm transfer"}</button>`;
}

function sent(id) {
  const w = state.withdrawals.find((withdrawal) => withdrawal.id === id);
  if (!w) return missing();
  if (w.step !== "completed") return bank();
  return `${heading("to bank")}<div class="g"></div><div class="tick">${icon("check", 34)}</div>
    <div class="big" style="font-size:40px;padding:20px 0 4px">${usd(w.received)}</div><div class="ctr k" style="margin-bottom:28px">sent to your bank</div>
    <div class="box">${line("bank", state.bank.name)}${line("account", `•••• ${state.bank.account}`)}${line("date", when(w.createdAt))}</div>
    <div class="g"></div><div class="ctr c" style="margin-bottom:16px">test money only. nothing real moved.</div><a class="cta" href="#/">done</a>`;
}

function history() {
  const name = (id) => state.clients.find((c) => c.id === id)?.name ?? "unknown sender";
  const events = [
    ...state.payments.map((p) => ({ at: p.paidAt, icon: "down", name: name(p.clientId), text: "paid", amount: `+${usd(p.amount)}`, colour: "ok", href: receipt(p.tx) })),
    ...state.clients.map((c) => ({ at: c.createdAt, icon: "link", name: c.name, text: "link created", amount: usd(c.asked), colour: "m", href: `#/link/${c.id}` })),
    ...state.withdrawals.map((w) => ({
      at: w.createdAt, icon: "send", name: state.bank.name, colour: "m", amount: `-${usd(w.amount)}`, href: w.tx ? receipt(w.tx) : "#/bank",
      text: w.step === "completed" ? "sent to bank" : w.step === "failed" ? "did not go through" : "sending",
    })),
  ].sort((a, b) => b.at - a.at);
  return `${heading("history")}<div class="col" style="gap:8px">${events.map((e) =>
    `<a class="r row" href="${e.href}" ${e.href.startsWith("#") ? "" : 'target="_blank" rel="noopener"'}>
      <span class="av" style="background:var(--${e.colour === "ok" ? "okb" : "sm"});color:var(--${e.colour})">${icon(e.icon, 18)}</span>
      <span class="col g"><span class="n">${esc(e.name)}</span><span class="c">${e.text} · ${when(e.at)}</span></span>
      <span class="n" style="color:var(--${e.colour})">${e.amount}</span></a>`).join("")
    || `<div class="c" style="padding:4px">nothing yet. payments show up here as they land.</div>`}</div>`;
}

const missing = () => `${heading("not found")}<div class="c">that page is not here.</div>`;

const message = (title, detail) => `<div class="r">${picture("/logo.png", "seedless", 44)}</div><div class="g"></div>
  <div class="ctr" style="font-size:22px;font-weight:600">${title}</div><div class="ctr c" style="margin-top:8px">${detail}</div><div class="g"></div>`;

function screen() {
  if (!state) return message("opening", "one moment.");
  if (state.phase === "setting-up") return message("setting up your account", "this takes about 30 seconds, the first time only.");
  if (state.phase === "failed") return message("setup did not finish", esc(state.problem));
  const [name = "", id] = location.hash.replace(/^#\/?/, "").split("/");
  return { "": home, new: newClient, link: () => link(id), bank, sent: () => sent(id), history }[name]?.() ?? missing();
}

/** Only touches the page when something changed, so typing and focus are never lost. */
function draw() {
  const next = screen();
  if (next === shown) return;
  const focus = document.activeElement?.dataset?.do;
  app.innerHTML = shown = next;
  if (focus) app.querySelector(`[data-do="${focus}"]`)?.focus();
}

let hideToast;
function say(text) {
  toast.textContent = text;
  clearTimeout(hideToast);
  hideToast = setTimeout(() => { toast.textContent = ""; }, 4_000);
}

async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function refresh() {
  state = await (await fetch("/api/state")).json();
  const done = state.withdrawals.find((w) => w.id === watching);
  if (done?.step === "completed" || done?.step === "failed") {
    watching = null;
    if (done.step === "failed") say("the bank did not take it. your money is still in your balance.");
    else if (location.hash === "#/bank") location.hash = `#/sent/${done.id}`;
  }
  draw();
}

const actions = {
  theme() {
    document.body.className = document.body.className === "d" ? "l" : "d";
    localStorage.setItem("theme", document.body.className);
    draw();
  },
  async copy({ id }) {
    await navigator.clipboard.writeText(`${location.origin}/pay/${id}`);
    say("link copied");
  },
  async withdraw(_, button) {
    button.disabled = true;
    button.textContent = "sending";
    try {
      watching = (await post("/api/withdrawals", { amount: state.bank.amount })).id;
    } finally {
      shown = "";
      await refresh();
    }
  },
};

addEventListener("click", (event) => {
  const button = event.target.closest("[data-do]");
  if (button) Promise.resolve(actions[button.dataset.do](button.dataset, button)).catch((error) => say(error.message));
});

addEventListener("input", ({ target }) => {
  if (target.id === "amount") target.style.width = `${Math.max(target.value.length, 4)}ch`;
});

addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.target.querySelector("button");
  button.disabled = true;
  try {
    const client = await post("/api/clients", Object.fromEntries(new FormData(event.target)));
    await refresh();
    location.hash = `#/link/${client.id}`;
  } catch (error) {
    say(error.message);
    button.disabled = false;
  }
});

addEventListener("hashchange", () => { draw(); app.scrollTop = 0; scrollTo(0, 0); });

document.body.className = localStorage.getItem("theme") === "l" ? "l" : "d";
draw();
for (;;) {
  await refresh().catch(() => say("the app is not running. start it again with npm start."));
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}
