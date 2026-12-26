import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertDatabasePaths, privateDirectory, reserveDatabaseFile, warnIfShared } from './private-storage.mjs';

export function storeName() {
  const name = process.env.LUMORA_STORE ?? 'local';
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(name)) {
    throw new Error('LUMORA_STORE debe ser un nombre local simple');
  }
  return name;
}

export function openStore() {
  const name = storeName();
  const directory = join(realpathSync(process.cwd()), '.lumora');
  privateDirectory(directory, 'Local storage directory');
  const databasePath = join(directory, name + '.sqlite');
  reserveDatabaseFile(databasePath, { allowExisting: true });
  assertDatabasePaths(databasePath);
  const database = new DatabaseSync(databasePath, { timeout: 5000 });
  try {
    database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    warnIfShared(databasePath + '-wal', 'SQLite WAL');
    warnIfShared(databasePath + '-shm', 'SQLite SHM');
    warnIfShared(databasePath + '-journal', 'SQLite rollback journal');
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
