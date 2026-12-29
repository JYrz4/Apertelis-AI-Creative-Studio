import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const suffix = randomBytes(6).toString('hex');
const freshStore = `verify-fresh-${suffix}`;
const upgradeStore = `verify-upgrade-${suffix}`;
const checksumStore = `verify-checksum-${suffix}`;
const backupFile = `verify-backup-${suffix}.sqlite`;

const lumoraDir = join(process.cwd(), '.lumora');
const backupPath = join(lumoraDir, 'backups', backupFile);
mkdirSync(lumoraDir, { recursive: true });

function storePath(name) {
  return join(lumoraDir, `${name}.sqlite`);
}

function cleanup(name) {
  for (const ext of ['', '-wal', '-shm']) {
    rmSync(storePath(name) + ext, { force: true });
  }
}

function runMigrate(store) {
  execFileSync(process.execPath, ['scripts/migrate.mjs'], {
    env: { ...process.env, LUMORA_STORE: store },
    stdio: 'pipe',
  });
}

function applyMigrationFile(db, filename) {
  const sql = readFileSync(join(process.cwd(), 'migrations', filename), 'utf8').replace(/\r\n/g, '\n');
  const checksum = createHash('sha256').update(sql).digest('hex');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL) STRICT');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(filename, checksum);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

try {
  // 1. Fresh install + idempotency
  runMigrate(freshStore);
  runMigrate(freshStore);
  const freshDb = new DatabaseSync(storePath(freshStore), { readOnly: true });
  const applied = freshDb.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r => r.name);
  assert.deepEqual(applied, ['001_initial.sql', '002_image_jobs.sql', '003_studio_consolidation.sql', '004_image_job_resolved_seed.sql', '005_credit_reservations.sql']);
  const tables = freshDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  for (const expected of ['users', 'principals', 'sessions', 'credits', 'credit_reservations', 'conversations', 'messages', 'images', 'image_jobs', 'attachments', 'saved_prompts', 'rate_limits']) {
    assert.ok(tables.includes(expected), `Missing table ${expected}`);
  }
  assert.equal(freshDb.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  freshDb.close();

  // 2. Stepwise upgrade 001 -> 002 -> 003 -> 004 -> 005 with seeded data preserved
  const upDb = new DatabaseSync(storePath(upgradeStore));
  upDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  applyMigrationFile(upDb, '001_initial.sql');
  const userId = Number(upDb.prepare("INSERT INTO users (name, email, password_hash) VALUES ('Ada', 'ada@test.local', 'hash')").run().lastInsertRowid);
  const principalId = Number(upDb.prepare('INSERT INTO principals (user_id) VALUES (?)').run(userId).lastInsertRowid);
  const convId = Number(upDb.prepare("INSERT INTO conversations (principal_id, title, mode) VALUES (?, 'Seeded Chat', 'general')").run(principalId).lastInsertRowid);
  upDb.prepare("INSERT INTO messages (conversation_id, role, content) VALUES (?, 'user', 'Hello from 001')").run(convId);
  const samplePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  upDb.prepare("INSERT INTO images (id, principal_id, png) VALUES ('img-001', ?, ?)").run(principalId, samplePng);
  applyMigrationFile(upDb, '002_image_jobs.sql');
  upDb.prepare(`
    INSERT INTO image_jobs (id, principal_id, request_key, input, state, created_ms, image_id)
    VALUES ('job-002', ?, 'req-key-0000000001', '{"prompt":"test"}', 'completed', 1700000000000, 'img-001')
  `).run(principalId);
  applyMigrationFile(upDb, '003_studio_consolidation.sql');
  // Simulate an existing 003 live job without a persisted automatic seed.
  upDb.prepare(`
    INSERT INTO image_jobs (id, principal_id, request_key, input, state, created_ms, provider, external_id, credit_held)
    VALUES ('job-003-live', ?, 'req-key-0000000002', '{"prompt":"test"}', 'processing', 1700000000001, 'comfyui', 'legacy-prompt', 1)
  `).run(principalId);
  applyMigrationFile(upDb, '004_image_job_resolved_seed.sql');
  upDb.prepare('INSERT INTO credits VALUES (?, ?, ?)').run(principalId, 12345, 870);
  upDb.close();

  runMigrate(upgradeStore);
  runMigrate(upgradeStore);

  const afterUp = new DatabaseSync(storePath(upgradeStore));
  assert.equal(afterUp.prepare('SELECT title, pinned, archived, folder FROM conversations WHERE id = ?').get(convId)?.title, 'Seeded Chat');
  assert.equal(afterUp.prepare('SELECT pinned FROM conversations WHERE id = ?').get(convId)?.pinned, 0);
  const savedImg = afterUp.prepare("SELECT png, tags, collection FROM images WHERE id = 'img-001'").get();
  assert.ok(Buffer.from(savedImg.png).equals(samplePng));
  assert.equal(savedImg.tags, '[]');
  const savedJob = afterUp.prepare("SELECT provider, progress, stage, credit_held, resolved_seed FROM image_jobs WHERE id = 'job-002'").get();
  assert.equal(savedJob.provider, 'mock');
  assert.equal(savedJob.progress, 0);
  assert.equal(savedJob.stage, 'queued');
  assert.equal(savedJob.credit_held, 0);
  assert.equal(savedJob.resolved_seed, null);
  const oldLive = afterUp.prepare("SELECT state, provider, external_id, credit_held, resolved_seed FROM image_jobs WHERE id = 'job-003-live'").get();
  assert.equal(oldLive.state, 'processing');
  assert.equal(oldLive.provider, 'comfyui');
  assert.equal(oldLive.external_id, 'legacy-prompt');
  assert.equal(oldLive.credit_held, 1);
  assert.equal(oldLive.resolved_seed, null);
  const storeSeed = afterUp.prepare("UPDATE image_jobs SET resolved_seed = ? WHERE id = 'job-003-live'");
  assert.throws(() => storeSeed.run(-1), /CHECK constraint failed/);
  assert.throws(() => storeSeed.run(9007199254740992n), /CHECK constraint failed/);
  storeSeed.run(0);
  assert.equal(afterUp.prepare("SELECT resolved_seed FROM image_jobs WHERE id = 'job-003-live'").get().resolved_seed, 0);
  storeSeed.run(Number.MAX_SAFE_INTEGER);
  assert.equal(afterUp.prepare('SELECT balance FROM credits WHERE principal_id = ? AND period = 12345').get(principalId)?.balance, 870);
  assert.equal(afterUp.prepare('SELECT count(*) AS n FROM credit_reservations').get()?.n, 0);
  assert.equal(afterUp.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.equal(afterUp.prepare('PRAGMA foreign_key_check').all().length, 0);
  afterUp.close();

  // 3. Atomic online backup verification
  const backupOut = execFileSync(process.execPath, ['scripts/backup.mjs', backupFile], {
    env: { ...process.env, LUMORA_STORE: upgradeStore },
    encoding: 'utf8',
  });
  const backupInfo = JSON.parse(backupOut.trim());
  assert.equal(backupInfo.ok, true);
  assert.ok(existsSync(backupPath));
  const restored = new DatabaseSync(backupPath, { readOnly: true });
  assert.equal(restored.prepare("SELECT content FROM messages WHERE conversation_id = ?").get(convId)?.content, 'Hello from 001');
  assert.equal(restored.prepare("SELECT count(*) AS c FROM image_jobs").get()?.c, 2);
  assert.equal(restored.prepare("SELECT resolved_seed FROM image_jobs WHERE id = 'job-003-live'").get().resolved_seed, Number.MAX_SAFE_INTEGER);
  assert.equal(restored.prepare('SELECT balance FROM credits WHERE principal_id = ?').get(principalId)?.balance, 870);
  restored.close();

  // 4. Checksum tampering detection
  runMigrate(checksumStore);
  const csDb = new DatabaseSync(storePath(checksumStore));
  csDb.prepare("UPDATE schema_migrations SET checksum = 'tampered' WHERE name = '001_initial.sql'").run();
  csDb.close();
  assert.throws(() => runMigrate(checksumStore), /Migracion aplicada con contenido distinto/);

  console.log('Migration and backup verification passed: fresh, upgrade 001->002->003->004->005, idempotency, backup integrity, checksum guard.');
} finally {
  cleanup(freshStore);
  cleanup(upgradeStore);
  cleanup(checksumStore);
  rmSync(backupPath, { force: true });
}
