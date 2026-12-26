import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync, symlinkSync, linkSync, lstatSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const migrate = resolve('scripts/migrate.mjs');
const backup = resolve('scripts/backup.mjs');
const env = { ...process.env, LUMORA_STORE: 'qa-link' };
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
function sqlite(p) { const db=new DatabaseSync(p); db.exec("CREATE TABLE fixture(value TEXT); INSERT INTO fixture VALUES('SYNTHETIC-SENTINEL')"); db.close(); }
function run(cwd, args) { return spawnSync(process.execPath, args, {cwd,env,encoding:'utf8'}); }
function rejected(result) { assert.notEqual(result.status, 0); assert.match(result.stderr, /\[privacy\]/); }
function sandbox(work) {
  const root=mkdtempSync(join(tmpdir(),'privacy-links-')); const cwd=join(root,'app'); const outside=join(root,'outside'); mkdirSync(cwd); mkdirSync(outside); cpSync(resolve('migrations'), join(cwd,'migrations'), {recursive:true});
  try { work(cwd,outside); } finally { rmSync(root,{recursive:true,force:true}); }
}
// Symlink creation on Windows depends on developer mode/ACL. These cases are
// POSIX fixtures; the implementation checks lstat/realpath on both platforms.
const posix = {skip: process.platform === 'win32'};

test('linked DB and dangling DB are rejected, outside sentinel unchanged', posix, ()=> sandbox((cwd,outside)=>{
  const dir=join(cwd,'.lumora'); mkdirSync(dir); const sentinel=join(outside,'original.sqlite'); sqlite(sentinel); const initial=hash(sentinel);
  const store=join(dir,'qa-link.sqlite'); symlinkSync(sentinel,store);
  rejected(run(cwd,[migrate])); assert.equal(hash(sentinel),initial); assert.equal(lstatSync(store).isSymbolicLink(),true);
  rmSync(store); const missing=join(outside,'missing.sqlite'); symlinkSync(missing,store);
  rejected(run(cwd,[migrate])); assert.equal(existsSync(missing),false); assert.equal(lstatSync(store).isSymbolicLink(),true);
}));

test('linked data directory and dangling data directory are rejected before writes', posix, ()=> sandbox((cwd,outside)=>{
  const sentinel=join(outside,'qa-link.sqlite'); sqlite(sentinel); const initial=hash(sentinel); const dir=join(cwd,'.lumora'); symlinkSync(outside,dir,'dir');
  rejected(run(cwd,[migrate])); assert.equal(hash(sentinel),initial); assert.equal(lstatSync(dir).isSymbolicLink(),true);
  rmSync(dir); const missing=join(outside,'missing-directory'); symlinkSync(missing,dir,'dir'); rejected(run(cwd,[migrate])); assert.equal(existsSync(missing),false);
}));

test('linked or dangling SQLite sidecars and hardlinked DB do not reach SQLite', posix, ()=> sandbox((cwd,outside)=>{
  const dir=join(cwd,'.lumora'); mkdirSync(dir); const store=join(dir,'qa-link.sqlite'); sqlite(store); const original=hash(store);
  const sentinel=join(outside,'sentinel'); writeFileSync(sentinel,'SYNTHETIC-SIDECAR'); const before=hash(sentinel);
  for (const suffix of ['-wal','-shm','-journal']) {
    const side=store+suffix; symlinkSync(sentinel,side); rejected(run(cwd,[migrate])); assert.equal(hash(store),original); assert.equal(hash(sentinel),before); rmSync(side);
    const missing=join(outside,'missing'+suffix); symlinkSync(missing,side); rejected(run(cwd,[migrate])); assert.equal(existsSync(missing),false); rmSync(side);
  }
  const alias=join(outside,'database-alias'); linkSync(store,alias); rejected(run(cwd,[migrate])); assert.equal(hash(alias),original);
}));

test('backup directory and dangling backup destination links cannot touch outside files', posix, ()=> sandbox((cwd,outside)=>{
  const dir=join(cwd,'.lumora'); mkdirSync(dir); const store=join(dir,'qa-link.sqlite'); sqlite(store); const storeHash=hash(store);
  const sentinel=join(outside,'target.sqlite'); sqlite(sentinel); const initial=hash(sentinel);
  const backups=join(dir,'backups'); symlinkSync(outside,backups,'dir'); rejected(run(cwd,[backup,'target.sqlite'])); assert.equal(hash(sentinel),initial); assert.equal(hash(store),storeHash);
  rmSync(backups); const missingDir=join(outside,'missing-backup-directory'); symlinkSync(missingDir,backups,'dir'); rejected(run(cwd,[backup,'target.sqlite'])); assert.equal(existsSync(missingDir),false); assert.equal(hash(store),storeHash);
  rmSync(backups); mkdirSync(backups); const target=join(backups,'target.sqlite'); symlinkSync(sentinel,target);
  rejected(run(cwd,[backup,'target.sqlite'])); assert.equal(hash(sentinel),initial); assert.equal(hash(store),storeHash);
  rmSync(target); const missing=join(outside,'blank.sqlite'); symlinkSync(missing,target); rejected(run(cwd,[backup,'target.sqlite'])); assert.equal(existsSync(missing),false); assert.equal(hash(store),storeHash);
  rmSync(target); symlinkSync(sentinel,target+'-journal'); rejected(run(cwd,[backup,'target.sqlite'])); assert.equal(existsSync(target),false); assert.equal(hash(sentinel),initial); assert.equal(hash(store),storeHash); rmSync(target+'-journal');
  const valid=run(cwd,[backup,'target.sqlite']); assert.equal(valid.status,0,valid.stderr); const copied=new DatabaseSync(target,{readOnly:true}); try {assert.equal(copied.prepare('SELECT value FROM fixture').get().value,'SYNTHETIC-SENTINEL');} finally {copied.close();}
}));

test('orphaned sidecar cannot create a new database; normal simple store works', posix, ()=> sandbox((cwd)=>{
  const dir=join(cwd,'.lumora');mkdirSync(dir);const store=join(dir,'qa-link.sqlite');const side=store+'-wal';writeFileSync(side,'SYNTHETIC-ORPHAN');
  const initial=hash(side);rejected(run(cwd,[migrate]));assert.equal(existsSync(store),false);assert.equal(hash(side),initial);rmSync(side);
  const result=run(cwd,[migrate]);assert.equal(result.status,0,result.stderr);assert.equal(existsSync(store),true);
}));

test('canonical working-directory alias still uses the real installation root', posix, ()=> sandbox((cwd,outside)=>{
  const alias=join(outside,'app-alias'); symlinkSync(cwd,alias,'dir'); const result=run(alias,[migrate]); assert.equal(result.status,0,result.stderr); assert.equal(existsSync(join(cwd,'.lumora','qa-link.sqlite')),true);
}));
