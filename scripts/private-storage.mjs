import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';

// Storage is deliberately a real child of the installation directory. The
// root is canonicalized by callers, so a supported working-directory alias
// is not confused with an unexpected alias inside the data directory.
function assertParent(path, label) {
  const parent = dirname(path);
  const st = lstatSync(parent);
  if (!st.isDirectory() || st.isSymbolicLink() || relative(parent, realpathSync(parent)) !== '') {
    throw new Error(`[privacy] Unsafe parent for ${label}; expected a real local directory, not a link.`);
  }
}

function entry(path, label, directory = false) {
  // lstat also detects dangling symlinks, unlike existsSync/statSync.
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return undefined;
  if (st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1) ||
      relative(path, realpathSync(path)) !== '') {
    throw new Error(`[privacy] Unsafe ${label}; links, aliases and unexpected file types are not supported.`);
  }
  return st;
}

// Creation modes are POSIX protections. Windows uses the caller's inherited ACL.
// Do not chmod existing user data or silently claim that its ACL is private.
export function warnIfShared(path, label) {
  if (process.platform === 'win32') return;
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error(`[privacy] Unexpected link at ${label}.`);
  if (st && (st.mode & 0o077)) {
    console.warn(`[privacy] ${label} has group/other permissions. Use a private installation directory; review existing permissions before storing personal data.`);
  }
}

export function privateDirectory(path, label) {
  assertParent(path, label);
  if (!entry(path, label, true)) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) { if (error?.code !== 'EEXIST') throw error; }
  }
  assertParent(path, label);
  if (!entry(path, label, true)) throw new Error(`[privacy] Missing ${label} after creation.`);
  warnIfShared(path, label);
}

// SQLite may access sidecars even before application SQL executes. Reject an
// alias or dangling link anywhere in this set before opening or creating a DB.
// Orphaned sidecars require a deliberate recovery, not an implicit new DB.
export function assertDatabasePaths(path, label = 'SQLite database') {
  assertParent(path, label);
  const db = entry(path, label);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (entry(path + suffix, label + ' sidecar ' + suffix) && !db) {
      throw new Error(`[privacy] Orphaned ${label} sidecar; restore the corresponding database in a private directory.`);
    }
  }
  return Boolean(db);
}

// SQLite inherits the database's mode for its WAL/SHM. Reserve a new empty
// file exclusively before calling SQLite. Existing files are not changed here.
export function reserveDatabaseFile(path, { allowExisting = false, label = 'SQLite database' } = {}) {
  if (assertDatabasePaths(path, label)) {
    if (!allowExisting) throw new Error(`[privacy] ${label} already exists; choose an unused name.`);
    warnIfShared(path, label);
    return false;
  }
  try {
    const fd = openSync(path, 'wx', 0o600);
    closeSync(fd);
  } catch (error) {
    if (!allowExisting || error?.code !== 'EEXIST') throw error;
    if (!assertDatabasePaths(path, label)) throw error;
    warnIfShared(path, label);
    return false;
  }
  if (!assertDatabasePaths(path, label)) throw new Error(`[privacy] Missing ${label} after reservation.`);
  return true;
}
