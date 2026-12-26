import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const source = pathToFileURL(resolve('scripts/store.mjs')).href;
const backup = resolve('scripts/backup.mjs');
const env = { ...process.env, LUMORA_STORE: 'privacy-fixture' };
const fixture = `import { openStore } from ${JSON.stringify(source)};
process.umask(0o022);
const db = openStore();
db.exec("CREATE TABLE IF NOT EXISTS fixture(value TEXT); INSERT INTO fixture VALUES('SYNTHETIC-DEMO')");
const { statSync } = await import('node:fs');
const mode = p => statSync(p).mode & 0o777;
console.log(JSON.stringify({dir:mode('.lumora'),db:mode('.lumora/privacy-fixture.sqlite'),wal:mode('.lumora/privacy-fixture.sqlite-wal'),shm:mode('.lumora/privacy-fixture.sqlite-shm')}));
db.close();`;

function run(cwd, args) {
  const child = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  return child;
}

test('new private POSIX SQLite, WAL, SHM and backup under ordinary umask', { skip: process.platform === 'win32' }, () => {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-fixture-'));
  try {
    const child = run(cwd, ['--input-type=module', '-e', fixture]);
    assert.deepEqual(JSON.parse(child.stdout), { dir: 0o700, db: 0o600, wal: 0o600, shm: 0o600 });
    run(cwd, [backup, 'explicit-backup.sqlite']);
    const path = join(cwd, '.lumora', 'backups', 'explicit-backup.sqlite');
    assert.equal(statSync(join(cwd, '.lumora', 'backups')).mode & 0o777, 0o700);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const db = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(db.prepare('SELECT value FROM fixture').get().value, 'SYNTHETIC-DEMO'); }
    finally { db.close(); }
    const repeat = spawnSync(process.execPath, [backup, 'explicit-backup.sqlite'], { cwd, env, encoding: 'utf8' });
    assert.notEqual(repeat.status, 0, 'backup must not overwrite an existing file');
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('existing broad permissions warn without chmod or loss of stored records', { skip: process.platform === 'win32' }, () => {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-existing-'));
  try {
    const dir = join(cwd, '.lumora'); mkdirSync(dir); chmodSync(dir, 0o755);
    const path = join(dir, 'privacy-fixture.sqlite');
    const original = new DatabaseSync(path);
    original.exec("CREATE TABLE fixture(value TEXT); INSERT INTO fixture VALUES('PRESERVE-ME')"); original.close(); chmodSync(path, 0o644);
    const child = run(cwd, ['--input-type=module', '-e', fixture]);
    assert.match(child.stderr, /Local storage directory has group\/other permissions/);
    assert.match(child.stderr, /SQLite database has group\/other permissions/);
    const modes = JSON.parse(child.stdout);
    assert.equal(modes.dir, 0o755); assert.equal(modes.db, 0o644);
    const reopened = new DatabaseSync(path, { readOnly: true });
    try { assert.deepEqual(reopened.prepare('SELECT value FROM fixture ORDER BY rowid').all().map(row => row.value), ['PRESERVE-ME', 'SYNTHETIC-DEMO']); }
    finally { reopened.close(); }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
