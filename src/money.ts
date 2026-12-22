// USDC on Stellar has 7 decimals. Amounts are bigint everywhere, never floats.
const UNIT = 10_000_000n;

export function parseAmount(text: string): bigint {
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!match) throw new Error(`not an amount: ${text}`);
  return BigInt(match[1]!) * UNIT + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatAmount(units: bigint): string {
  const sign = units < 0n ? "-" : "";
  const abs = units < 0n ? -units : units;
  const decimals = (abs % UNIT).toString().padStart(7, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${sign}${abs / UNIT}.${decimals}`;
}
