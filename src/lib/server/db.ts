import { openStore } from "../../../scripts/store.mjs";

type Database = ReturnType<typeof openStore>;
const runtime = globalThis as typeof globalThis & { lumoraDatabase?: Database };

export function database() {
  return runtime.lumoraDatabase ??= openStore();
}

export function transaction<T>(work: (db: Database) => T): T {
  const db = database();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
