import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

// Loaded only in the disposable Next test child. Stop at the first result
// write, after the debit, without executing exception/refund handlers.
assert.match(process.env.LUMORA_STORE, /^test-[a-f0-9]{12}$/);
assert.equal(process.env.LUMORA_CHAT_MODE, 'mock');
assert.equal(process.env.LUMORA_IMAGE_MODE, 'mock');
const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (sql) {
  if (/^\s*INSERT INTO (messages|images)\b/i.test(sql)) process.exit(79);
  return prepare.call(this, sql);
};
