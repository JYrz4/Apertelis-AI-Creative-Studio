import { realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, storeName as getStoreName } from './store.mjs';
import { assertDatabasePaths, privateDirectory, reserveDatabaseFile, warnIfShared } from './private-storage.mjs';

const storeName = getStoreName();
const storageDir = join(realpathSync(process.cwd()), '.lumora');
const backupDir = join(storageDir, 'backups');
privateDirectory(storageDir, 'Local storage directory');
privateDirectory(backupDir, 'Backup directory');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const requested = process.argv[2]?.trim();
const safeName = requested
  ? (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}\.sqlite$/.test(requested) ? requested : null)
  : `${storeName}-${stamp}.sqlite`;

if (!safeName) {
  throw new Error('Nombre de copia no válido. Usa un nombre simple terminado en .sqlite');
}

const targetPath = resolve(backupDir, safeName);
if (assertDatabasePaths(targetPath, 'SQLite backup')) {
  throw new Error('Ya existe una copia con ese nombre: ' + safeName);
}

const db = openStore();
let backupDb;
try {
  // VACUUM INTO accepts an exclusively reserved, empty file. Never overwrite.
  reserveDatabaseFile(targetPath, { label: 'SQLite backup' });
  assertDatabasePaths(targetPath, 'SQLite backup');
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  assertDatabasePaths(targetPath, 'SQLite backup');
  warnIfShared(targetPath, 'SQLite backup');
  backupDb = new DatabaseSync(targetPath, { readOnly: true });
  const integrity = backupDb.prepare('PRAGMA integrity_check').get();
  const fkIssues = backupDb.prepare('PRAGMA foreign_key_check').all();
  if (integrity?.integrity_check !== 'ok') {
    throw new Error('La comprobación de integridad falló en la copia');
  }
  if (fkIssues.length > 0) {
    throw new Error(`Se detectaron ${fkIssues.length} problemas de claves foráneas en la copia`);
  }
  const bytes = statSync(targetPath).size;
  console.log(JSON.stringify({ ok: true, store: storeName, file: `.lumora/backups/${safeName}`, bytes, integrity: 'ok', foreignKeys: 0 }));
} finally {
  backupDb?.close();
  db.close();
}
