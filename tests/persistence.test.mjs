import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const first = app.client(), second = app.client();
const json = async response => (await response).json();
const jobs = () => json(first.request('/api/image-jobs'));
const post = (key, prompt = 'Un paisaje de prueba') => first.request('/api/image-jobs', {
  method: 'POST', headers: { 'idempotency-key': key }, json: { prompt, style_preset: 'general' },
});

before(async () => {
  app.migrate();
  app.migrate();
  await app.start();
  for (const browser of [first, second]) assert.equal((await browser.request('/api/me')).status, 200);
});
after(() => app.dispose());

async function waitForJob(id, status) {
  for (let i = 0; i < 80; i++) {
    const { jobs: items } = await jobs();
    const item = items.find(row => row.id === id);
    if (item?.status === status) return item;
    await delay(50);
  }
  assert.fail('El trabajo no llegó al estado ' + status);
}

let original;
test('deduplica solicitudes concurrentes y guarda imagen y saldo exactamente una vez', async () => {
  const key = 'fixture-idempotency-one';
  const results = await Promise.all([post(key), post(key), post(key)]);
  assert.deepEqual(results.map(r => r.status), [202, 202, 202]);
  const ids = await Promise.all(results.map(json));
  assert.equal(new Set(ids.map(row => row.id)).size, 1);
  original = await waitForJob(ids[0].id, 'completed');
  assert.equal((await jobs()).tokensRemaining, 75);
  assert.equal((await post(key, 'Otro prompt')).status, 409);
  assert.equal((await json(first.request('/api/gallery'))).images.length, 1);
  assert.equal((await json(second.request('/api/gallery'))).images.length, 0);
  assert.equal((await json(second.request('/api/image-jobs'))).jobs.length, 0);
  assert.equal((await second.request(original.imageUrl)).status, 404);
  assert.equal((await second.request('/api/image-jobs?id=' + original.id, { method: 'DELETE' })).status, 404);
  const image = (await json(first.request('/api/gallery'))).images[0];
  assert.equal(image.metadata.parameters.prompt, 'Un paisaje de prueba');
  const favorite = { method: 'PATCH', json: { id: image.id, favorite: true } };
  assert.equal((await second.request('/api/gallery', favorite)).status, 404);
  assert.equal((await first.request('/api/gallery', favorite)).status, 200);
});

function prepareInterruptedJobs() {
  const db = new DatabaseSync(app.storagePath);
  try {
    const owner = db.prepare('SELECT principal_id FROM image_jobs WHERE id = ?').get(original.id).principal_id;
    const input = JSON.stringify(original.parameters);
    const insert = db.prepare(`
      INSERT INTO image_jobs (id, principal_id, request_key, input, state, created_ms, lease_until, claim)
      VALUES (?, ?, ?, ?, 'processing', ?, ?, 'interrupted')
    `);
    insert.run('cancel-fixture', owner, 'cancel-fixture-key', input, Date.now(), Date.now() + 60_000);
    return owner;
  } finally { db.close(); }
}

function enqueueInterrupted(owner, id, input) {
  const db = new DatabaseSync(app.storagePath);
  try {
    db.prepare(`
      INSERT INTO image_jobs (id, principal_id, request_key, input, state, created_ms, lease_until, claim)
      VALUES (?, ?, ?, ?, 'processing', ?, 0, 'interrupted')
    `).run(id, owner, id + '-key', JSON.stringify(input), Date.now());
  } finally { db.close(); }
}

test('reabre la biblioteca tras reiniciar, cancela sin cargo y recupera una concesión vencida', async () => {
  await app.stop();
  const owner = prepareInterruptedJobs();
  await app.start();
  const gallery = (await json(first.request('/api/gallery'))).images;
  assert.equal(gallery[0].favorite, true);
  assert.equal((await first.request(gallery[0].url)).status, 200);
  assert.equal((await post('fixture-another-active')).status, 409);
  assert.equal((await first.request('/api/image-jobs?id=cancel-fixture', { method: 'DELETE' })).status, 200);
  assert.equal((await waitForJob('cancel-fixture', 'failed')).error, 'Generación cancelada');
  assert.equal((await jobs()).tokensRemaining, 75);
  await app.stop();
  enqueueInterrupted(owner, 'resume-fixture', original.parameters);
  await app.start();
  await waitForJob('resume-fixture', 'completed');
  assert.equal((await jobs()).tokensRemaining, 50);
  assert.equal((await json(first.request('/api/gallery'))).images.length, 2);
});

test('registra una generación fallida y un reintento válido sin duplicar cargos', async () => {
  await app.stop();
  const db = new DatabaseSync(app.storagePath);
  const owner = db.prepare('SELECT principal_id FROM image_jobs WHERE id = ?').get(original.id).principal_id;
  db.close();
  enqueueInterrupted(owner, 'broken-fixture', { ...original.parameters, width: 0 });
  await app.start();
  await waitForJob('broken-fixture', 'failed');
  assert.equal((await jobs()).tokensRemaining, 50);
  const response = await post('fixture-explicit-retry');
  assert.equal(response.status, 202);
  await waitForJob((await response.json()).id, 'completed');
  assert.equal((await jobs()).tokensRemaining, 25);
});

test('pagina conversaciones y mensajes con cursores estables y aplica propiedad', async () => {
  await app.stop();
  const db = new DatabaseSync(app.storagePath);
  const owner = db.prepare('SELECT principal_id FROM image_jobs WHERE id = ?').get(original.id).principal_id;
  const conversation = db.prepare("INSERT INTO conversations (principal_id,title,mode) VALUES (?,?,'general')");
  const message = db.prepare("INSERT INTO messages (conversation_id,role,content) VALUES (?,'user',?)");
  for (let i = 0; i < 20; i++) conversation.run(owner, 'Conversación ' + i);
  const id = Number(conversation.run(owner, 'Conversación extensa').lastInsertRowid);
  for (let i = 0; i < 46; i++) message.run(id, 'Mensaje ' + i);
  db.close();
  await app.start();
  const list = await json(first.request('/api/conversations?summary=1'));
  assert.equal(list.conversations.length, 20);
  assert.equal(list.conversations[0].messages, undefined);
  const older = await json(first.request('/api/conversations?summary=1&before=' + list.nextCursor));
  assert.equal(older.conversations.length, 1);
  const path = '/api/conversations/messages?id=' + id;
  assert.equal((await second.request(path)).status, 404);
  const recent = await json(first.request(path));
  const earlier = await json(first.request(path + '&before=' + recent.nextCursor));
  const oldest = await json(first.request(path + '&before=' + earlier.nextCursor));
  assert.deepEqual([...oldest.messages,...earlier.messages,...recent.messages].map(row => row.content),
    Array.from({length:46}, (_, index) => 'Mensaje ' + index));
  assert.equal(oldest.nextCursor, null);
});
