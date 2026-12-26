import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openStore } from './store.mjs';

const db = openStore();
try {
  db.exec('BEGIN IMMEDIATE');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL) STRICT');
  for (const name of readdirSync('migrations').filter(name => /^\d+_.*\.sql$/.test(name)).sort()) {
    const sql = readFileSync('migrations/' + name, 'utf8').replace(/\r\n/g, '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previous = db.prepare('SELECT checksum FROM schema_migrations WHERE name = ?').get(name);
    if (previous) {
      if (previous.checksum !== checksum) throw new Error('Migracion aplicada con contenido distinto: ' + name);
      continue;
    }
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, checksum);
    console.log('Aplicada ' + name);
  }
  db.exec('COMMIT');
} finally {
  db.close();
}
