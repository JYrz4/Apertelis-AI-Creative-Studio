import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('migraciones 001->002->003->004->005, idempotencia, copia atómica y detección de alteraciones', () => {
  const out = execFileSync(process.execPath, ['scripts/verify-migrations.mjs'], { encoding: 'utf8' });
  assert.match(out, /Migration and backup verification passed/);
});
