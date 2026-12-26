import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { shareablePng } from '../src/lib/server/png-privacy.ts';
import { localApp } from './support/local-app.mjs';

const signature = Buffer.from([137,80,78,71,13,10,26,10]);
const canary = 'SYNTHETIC-PROMPT-ONLY-NOT-PRIVATE';
function chunk(kind, data = Buffer.alloc(0)) {
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const payload = Buffer.concat([Buffer.from(kind), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(payload));
  return Buffer.concat([size, payload, crc]);
}
function ihdr(type, depth=8) {
  const b = Buffer.alloc(13); b.writeUInt32BE(2, 0); b.writeUInt32BE(1, 4); b[8] = depth; b[9] = type;
  return chunk('IHDR', b);
}
function fixture(type=6, depth=8) {
  const indexed = type === 3;
  const palette = indexed ? [chunk('PLTE', Buffer.from([10,20,30,40,50,60])), chunk('tRNS', Buffer.from([0,127]))] : [];
  const row = indexed ? [0,0,1] : depth === 16 ? [0,0x12,0x34,0x56,0x78,0x9a,0xbc,0xde,0xf0,0x01,0x23,0x45,0x67,0x89,0xab,0xcd,0xef] : [0,10,20,30,0,40,50,60,127];
  const idat = chunk('IDAT', deflateSync(Buffer.from(row)));
  const critical = [signature, ihdr(type, depth), ...palette, idat, chunk('IEND')];
  const raw = Buffer.concat([...critical.slice(0,-2), chunk('tEXt', Buffer.from('prompt\0'+canary)), chunk('zTXt', Buffer.concat([Buffer.from('compressed\0\0'),deflateSync(Buffer.from(canary))])), chunk('iTXt', Buffer.from('workflow\0\0\0\0\0'+canary)), chunk('eXIf',Buffer.from(canary)),chunk('iCCP',Buffer.from(canary)),chunk('prIV',Buffer.from(canary)),...critical.slice(-2),Buffer.from(canary)]);
  return { raw, clean: Buffer.concat(critical) };
}

for (const [type, depth] of [[6,8],[6,16],[3,8]]) {
  test(`PNG metadata filtering preserves exact pixel chunks and alpha (${type}/${depth})`, async () => {
    const {raw,clean} = fixture(type,depth);
    const digest = b=>createHash('sha256').update(b).digest('hex');
    const before = digest(raw), shared = shareablePng(raw);
    assert.deepEqual(shared,clean); assert.equal(shared.includes(canary),false); assert.equal(digest(raw),before);
    const decoded = await sharp(shared).ensureAlpha().raw({depth:'ushort'}).toBuffer();
    const reference = await sharp(clean).ensureAlpha().raw({depth:'ushort'}).toBuffer();
    assert.deepEqual(decoded,reference);
    assert.deepEqual(shareablePng(shared),shared);
  });
}

test('ordinary provider PNG without private metadata remains byte-for-byte unchanged', async () => {
  const png = await sharp({create:{width:512,height:512,channels:3,background:'#224466'}}).png().toBuffer();
  assert.deepEqual(shareablePng(png),png);
});

test('PNG filtering rejects truncation, corrupt CRC, malformed sizes and unknown critical chunks', () => {
  const {clean} = fixture();
  assert.throws(()=>shareablePng(clean.subarray(0,-1)));
  const corrupt = Buffer.from(clean); corrupt[corrupt.length-1] ^= 1; assert.throws(()=>shareablePng(corrupt));
  const invalid = Buffer.concat([signature,ihdr(6),chunk('DATA',Buffer.alloc(10)),clean.subarray(33)]);
  assert.throws(()=>shareablePng(invalid));
  assert.throws(()=>shareablePng(Buffer.from(signature)));
});

test('image route defaults to sanitized PNG, owner-only explicit original, DB bytes unchanged', async () => {
  const app = localApp();
  const {raw,clean} = fixture();
  const id = randomUUID();
  try {
    app.migrate(); await app.start();
    const client = app.client(); assert.equal((await client.request('/api/me')).status, 200);
    const db = new DatabaseSync(app.storagePath);
    try {
      const owner = db.prepare('SELECT id FROM principals ORDER BY id LIMIT 1').get().id;
      db.prepare('INSERT INTO images (id, principal_id, png, metadata, created_ms) VALUES(?,?,?,?,?)').run(id,owner,raw,'{}',Date.now());
    } finally { db.close(); }
    const path = '/api/images/'+id;
    const safe = await client.request(path); assert.equal(safe.status,200); assert.deepEqual(Buffer.from(await safe.arrayBuffer()),clean);
    assert.match(safe.headers.get('cache-control'), /no-store/);
    const original = await client.request(path+'?original=1'); assert.equal(original.status,200); assert.match(original.headers.get('content-disposition'), /attachment/); assert.deepEqual(Buffer.from(await original.arrayBuffer()),raw);
    const unrelated = app.client(); assert.equal((await unrelated.request(path+'?original=1')).status,401);
    assert.equal((await unrelated.request('/api/me')).status,200);
    assert.equal((await unrelated.request(path)).status,404); assert.equal((await unrelated.request(path+'?original=1')).status,404);
    const db2 = new DatabaseSync(app.storagePath, {readOnly: true});
    try { assert.deepEqual(Buffer.from(db2.prepare('SELECT png FROM images WHERE id=?').get(id).png),raw); }
    finally { db2.close(); }
  } finally { await app.dispose(); }
});
