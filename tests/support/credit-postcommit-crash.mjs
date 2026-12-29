import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
assert.match(process.env.LUMORA_STORE,/^test-[a-f0-9]{12}$/);
assert.equal(process.env.LUMORA_CHAT_MODE,'live');
const prepare=DatabaseSync.prototype.prepare,exec=DatabaseSync.prototype.exec;
let messageWrite=false;
DatabaseSync.prototype.prepare=function(sql){
  if(/^\s*INSERT INTO messages\b/i.test(sql))messageWrite=true;
  return prepare.call(this,sql);
};
DatabaseSync.prototype.exec=function(sql){
  const result=exec.call(this,sql);
  if(messageWrite && /^\s*COMMIT\s*;?\s*$/i.test(sql))process.exit(79);
  return result;
};
