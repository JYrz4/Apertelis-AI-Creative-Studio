import { database } from "./db";
import { HttpError } from "./errors";

export function limit(scope: string, maximum: number, windowMs = 60_000) {
  const period = Math.floor(Date.now() / windowMs);
  const updated = database().prepare(`
    INSERT INTO rate_limits VALUES (?, ?, 1)
    ON CONFLICT(scope) DO UPDATE SET period = excluded.period,
      count = CASE WHEN rate_limits.period = excluded.period THEN rate_limits.count + 1 ELSE 1 END
    WHERE rate_limits.period <> excluded.period OR rate_limits.count < ?
  `).run(scope, period, maximum);
  if (!updated.changes) throw new HttpError(429, "Demasiadas solicitudes");
}

