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
  const entry = database().prepare("SELECT balance FROM credits WHERE principal_id = ? AND period = ?")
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

export function refundHeld(principal: Principal, held: HeldCredit) {
  refundHeldInTransaction(database(), principal, held);
}

export function reserveCredits(principal: Principal, kind: CreditOperation): HeldCredit {
  return transaction(db => {
    const debit = chargeInTransaction(db, principal, kind);
    if (!debit) throw new HttpError(402, "No tienes suficientes créditos");
    return debit;
  });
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
      return { ...persist(db, value), ...balance(principal) };
    });
  } catch (error) {
    if (held) refundHeld(principal, held);
    throw error;
  }
}
