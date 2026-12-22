const ICONS = {x:'<path d="M18 6 6 18M6 6l12 12"/>',plus:'<path d="M12 5v14M5 12h14"/>',send:'<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4z"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',check:'<path d="M20 6 9 17l-5-5"/>',copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',ext:'<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
down:'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'};

export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const usd = (amount) => `$${amount}`;
export const icon = (name, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
export const picture = (src, alt, size) => `<img src="${src}" alt="${alt}" width="${size}" height="${size}" style="border-radius:50%">`;
export const line = (key, value) => `<div class="r sb"><span class="k">${key}</span><span class="n">${esc(value)}</span></div>`;
export const receipt = (tx) => `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(tx)}`;

export function when(time) {
  const date = new Date(time), midnight = new Date().setHours(0, 0, 0, 0);
  const clock = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (time >= midnight) return `today, ${clock}`;
  if (time >= midnight - 86_400_000) return `yesterday, ${clock}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toLowerCase()}, ${clock}`;
}

const toast = document.getElementById("toast");
let hideToast;
export function say(text) {
  toast.textContent = text;
  clearTimeout(hideToast);
  hideToast = setTimeout(() => { toast.textContent = ""; }, 4_000);
}

export async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
