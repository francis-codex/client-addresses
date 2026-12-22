import { DatabaseSync } from "node:sqlite";

export type Client = { id: string; name: string; note: string; asked: bigint; address: string; createdAt: number };
export type Payment = { eventId: string; clientId: string | null; from: string; amount: bigint; tx: string; paidAt: number };
export type Status = "waiting" | "paid" | "short" | "extra";
export type ClientSummary = Client & { received: bigint; status: Status; difference: bigint };
export type WithdrawalStep = "started" | "collected" | "sent" | "completed" | "failed";
export type Withdrawal = {
  id: string; amount: bigint; step: WithdrawalStep; collectTx: string | null; sendTx: string | null;
  received: string | null; fee: string | null; createdAt: number;
};

type Row = Record<string, unknown>;

export function statusOf(asked: bigint, received: bigint): Status {
  if (received === 0n) return "waiting";
  if (received === asked) return "paid";
  return received < asked ? "short" : "extra";
}

/**
 * Our own record of who paid. Stellar's public servers only keep about a week
 * of events, so anything we have seen is written down here.
 */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      pragma journal_mode = wal;
      create table if not exists clients (
        id text primary key, name text not null, note text not null,
        asked text not null, address text not null unique, created_at integer not null);
      create table if not exists payments (
        event_id text primary key, client_id text, sender text not null,
        amount text not null, tx text not null, paid_at integer not null);
      create table if not exists withdrawals (
        id text primary key, amount text not null, step text not null, collect_tx text,
        send_tx text, received text, fee text, created_at integer not null);
      create table if not exists settings (key text primary key, value text not null);
    `);
  }

  close() { this.db.close(); }

  get(key: string): string | null {
    const row = this.db.prepare("select value from settings where key = ?").get(key) as Row | undefined;
    return row ? String(row.value) : null;
  }

  set(key: string, value: string) {
    this.db.prepare("insert into settings values (?, ?) on conflict (key) do update set value = excluded.value").run(key, value);
  }

  addClient(c: Client) {
    this.db.prepare("insert into clients values (?, ?, ?, ?, ?, ?)")
      .run(c.id, c.name, c.note, c.asked.toString(), c.address, c.createdAt);
  }

  clients(): ClientSummary[] {
    const received = new Map<string, bigint>();
    for (const p of this.payments()) {
      if (p.clientId) received.set(p.clientId, (received.get(p.clientId) ?? 0n) + p.amount);
    }
    const rows = this.db.prepare("select * from clients order by created_at desc, rowid desc").all() as Row[];
    return rows.map((r) => {
      const asked = BigInt(String(r.asked));
      const got = received.get(String(r.id)) ?? 0n;
      return {
        id: String(r.id), name: String(r.name), note: String(r.note), asked, address: String(r.address),
        createdAt: Number(r.created_at), received: got, status: statusOf(asked, got), difference: got - asked,
      };
    });
  }

  client(id: string): ClientSummary | null {
    return this.clients().find((c) => c.id === id) ?? null;
  }

  payments(): Payment[] {
    const rows = this.db.prepare("select * from payments order by paid_at desc, event_id desc").all() as Row[];
    return rows.map((r) => ({
      eventId: String(r.event_id), clientId: r.client_id === null ? null : String(r.client_id),
      from: String(r.sender), amount: BigInt(String(r.amount)), tx: String(r.tx), paidAt: Number(r.paid_at),
    }));
  }

  /** Payments and the place we read up to are saved together, so a crash can never skip or double count one. */
  savePayments(payments: Payment[], cursor: string) {
    this.db.exec("begin immediate");
    try {
      const insert = this.db.prepare("insert or ignore into payments values (?, ?, ?, ?, ?, ?)");
      for (const p of payments) insert.run(p.eventId, p.clientId, p.from, p.amount.toString(), p.tx, p.paidAt);
      this.set("cursor", cursor);
      this.db.exec("commit");
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
  }

  saveWithdrawal(w: Withdrawal) {
    this.db.prepare(`insert into withdrawals values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict (id) do update set amount = excluded.amount, step = excluded.step, collect_tx = excluded.collect_tx,
      send_tx = excluded.send_tx, received = excluded.received, fee = excluded.fee`)
      .run(w.id, w.amount.toString(), w.step, w.collectTx, w.sendTx, w.received, w.fee, w.createdAt);
  }

  withdrawals(): Withdrawal[] {
    const rows = this.db.prepare("select * from withdrawals order by created_at desc, rowid desc").all() as Row[];
    const text = (v: unknown) => (v === null ? null : String(v));
    return rows.map((r) => ({
      id: String(r.id), amount: BigInt(String(r.amount)), step: String(r.step) as WithdrawalStep,
      collectTx: text(r.collect_tx), sendTx: text(r.send_tx), received: text(r.received), fee: text(r.fee),
      createdAt: Number(r.created_at),
    }));
  }
}
