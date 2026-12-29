import { randomUUID } from "node:crypto";
import { database, transaction } from "./db";
import { HttpError } from "./errors";
import type { Principal } from "./auth";

const DAY = 86_400_000;
const RESET = 8 * 3_600_000;

export function allowance(principal: Principal) {
  const plan = principal.role ?? "guest";
  const maxTokens = plan === "admin" ? -1 : plan === "guest" ? 100 : 1000;
  const period = Math.floor((Date.now() - RESET) / DAY);
  return { plan, maxTokens, period, nextResetAt: new Date((period + 1) * DAY + RESET).toISOString() };
}

export function balance(principal: Principal) {
  const { period, ...info } = allowance(principal);
  if (info.plan === "admin") return { ...info, tokensRemaining: -1 };
  const db = database();
  if (db.isTransaction) recoverReservations(db, principal.id);
  else transaction(store => recoverReservations(store, principal.id));
  const entry = db.prepare("SELECT balance FROM credits WHERE principal_id = ? AND period = ?")
    .get(principal.id, period);
  return { ...info, tokensRemaining: Number(entry?.balance ?? info.maxTokens) };
}

export type CreditOperation = "chat" | "image";
type Store = ReturnType<typeof database>;
export type HeldCredit = { period: number; cost: number };

export function operationPrice(plan: ReturnType<typeof allowance>["plan"], kind: CreditOperation) {
  return kind === "chat" ? 10 : plan === "guest" ? 25 : 50;
}

export function chargeInTransaction(db: Store, principal: Principal, kind: CreditOperation): HeldCredit | null {
  const { period, maxTokens, plan } = allowance(principal);
  const cost = operationPrice(plan, kind);
  if (plan === "admin") return { period, cost: 0 };
  db.prepare(`
    INSERT INTO credits VALUES (?, ?, ?)
    ON CONFLICT(principal_id) DO UPDATE SET period = excluded.period, balance = excluded.balance
    WHERE credits.period < excluded.period
  `).run(principal.id, period, maxTokens);
  const result = db.prepare("UPDATE credits SET balance = balance - ? WHERE principal_id = ? AND period = ? AND balance >= ?")
    .run(cost, principal.id, period, cost);
  return result.changes ? { period, cost } : null;
}

export function refundHeldInTransaction(db: Store, principal: Principal, held: HeldCredit) {
  if (!held.cost) return;
  const maxTokens = allowance(principal).maxTokens;
  if (maxTokens === -1) return;
  db.prepare("UPDATE credits SET balance = min(balance + ?, ?) WHERE principal_id = ? AND period = ?")
    .run(held.cost, maxTokens, principal.id, held.period);
}

// A reservation is separate from the durable image_jobs queue, which already
// owns its own claim, external ID and refund lifecycle.
type Reservation = HeldCredit & { id?: string; heartbeat?: ReturnType<typeof setInterval> };
const LEASE_MS = 120_000;
const HEARTBEAT_MS = 15_000;

function ownerExited(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (issue) {
    // Lack of permission (or any uncertain status) is not evidence of death.
    return (issue as NodeJS.ErrnoException).code === "ESRCH";
  }
}

function refundReservation(db: Store, id: string, principalId: number) {
  const row = db.prepare(`
    DELETE FROM credit_reservations WHERE id = ? AND principal_id = ?
    RETURNING period, cost, allowance
  `).get(id, principalId);
  if (!row) return;
  db.prepare("UPDATE credits SET balance = min(balance + ?, ?) WHERE principal_id = ? AND period = ?")
    .run(Number(row.cost), Number(row.allowance), principalId, Number(row.period));
}

function recoverReservations(db: Store, principalId: number) {
  // Caller holds BEGIN IMMEDIATE. No other process can renew, refund or
  // consume the reservation between the observation and the deletion.
  const now = Date.now();
  const rows = db.prepare("SELECT id, owner_pid, lease_until FROM credit_reservations WHERE principal_id = ?").all(principalId);
  for (const row of rows) {
    // Same-host local SQLite store. ESRCH enables immediate crash recovery;
    // expiry also covers PID reuse and suspended/unresponsive owners.
    if (Number(row.lease_until) <= now || ownerExited(Number(row.owner_pid))) {
      refundReservation(db, String(row.id), principalId);
    }
  }
}

export function consumeHeldInTransaction(db: Store, principal: Principal, held: Reservation) {
  if (!held.id) return;
  const result = db.prepare("DELETE FROM credit_reservations WHERE id = ? AND principal_id = ? AND owner_pid = ? AND lease_until > ?")
    .run(held.id, principal.id, process.pid, Date.now());
  if (!result.changes) throw new HttpError(409, "La reserva de créditos ya no está activa");
  // Deletion and persistence share a transaction; rollback restores the hold.
}

export function refundHeld(principal: Principal, held: Reservation) {
  if (held.heartbeat) clearInterval(held.heartbeat);
  if (held.id) transaction(db => refundReservation(db, held.id!, principal.id));
}

export function releaseHeld(held: Reservation) {
  if (held.heartbeat) clearInterval(held.heartbeat);
}

export function reserveCredits(principal: Principal, kind: CreditOperation): Reservation {
  const held: Reservation = transaction(db => {
    recoverReservations(db, principal.id);
    const debit = chargeInTransaction(db, principal, kind);
    if (!debit) throw new HttpError(402, "No tienes suficientes créditos");
    if (!debit.cost) return debit;
    const id = randomUUID();
    db.prepare(`
      INSERT INTO credit_reservations (id, principal_id, period, cost, allowance, owner_pid, lease_until)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, principal.id, debit.period, debit.cost, allowance(principal).maxTokens, process.pid, Date.now() + LEASE_MS);
    return { ...debit, id };
  });
  if (held.id) {
    const id = held.id;
    held.heartbeat = setInterval(() => {
      try {
        const now = Date.now();
        const renewed = database().prepare("UPDATE credit_reservations SET lease_until = ? WHERE id = ? AND principal_id = ? AND owner_pid = ? AND lease_until > ?")
          .run(now + LEASE_MS, id, principal.id, process.pid, now);
        if (!renewed.changes) releaseHeld(held);
      } catch {
        // Transient SQLite contention may resolve on the next heartbeat.
        // Expired holds cannot be revived; finalization then fails closed.
      }
    }, HEARTBEAT_MS);
    held.heartbeat.unref();
  }
  return held;
}

export function ensureCanAfford(principal: Principal, kind: CreditOperation) {
  const { tokensRemaining, plan } = balance(principal);
  if (tokensRemaining !== -1 && tokensRemaining < operationPrice(plan, kind)) {
    throw new HttpError(402, "No tienes suficientes créditos");
  }
}

export async function withCredits<T, R extends object>(
  principal: Principal, kind: CreditOperation, simulated: boolean,
  prepare: () => Promise<T>, persist: (db: Store, value: T) => R,
) {
  if (simulated) ensureCanAfford(principal, kind);
  // Real providers still reserve first. A local demo has no external cost:
  // persist its result and debit in a single transaction, with no await inside.
  const held = simulated ? null : reserveCredits(principal, kind);
  try {
    const value = await prepare();
    return transaction(db => {
      if (!held) {
        const debit = chargeInTransaction(db, principal, kind);
        if (!debit) throw new HttpError(402, "No tienes suficientes créditos");
      }
      if (held) consumeHeldInTransaction(db, principal, held);
      return { ...persist(db, value), ...balance(principal) };
    });
  } catch (error) {
    if (held) refundHeld(principal, held);
    throw error;
  } finally {
    if (held) releaseHeld(held);
  }
}
