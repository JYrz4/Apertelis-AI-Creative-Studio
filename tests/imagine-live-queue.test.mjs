import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { localApp } from './support/local-app.mjs';

// Each case owns its store, principal and loopback provider. A failed
// recovery must never decide another case's opening balance or gallery.
let app, guest, server, origin, png, stats, completeNow, jobCounter, unrelatedRunning, holdPromptResponse, releasePromptResponse;

beforeEach(async () => {
  app = localApp();
  guest = app.client();
  stats = { promptCalls: 0, uploadCalls: 0, cancelDeletes: [], interrupts: 0, lastWorkflow: null };
  completeNow = false;
  unrelatedRunning = false;
  holdPromptResponse = false;
  releasePromptResponse = undefined;
  jobCounter = 0;
  png = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#224466' } }).png().toBuffer();
  server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (val, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(val));
    const readBody = async () => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      return Buffer.concat(chunks);
    };

    if (url.pathname === '/system_stats') {
      return json({ system: { comfyui_version: '0.3.99' } });
    }
    if (url.pathname === '/object_info/CheckpointLoaderSimple') {
      return json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['test-ckpt.safetensors']] } } } });
    }
    if (url.pathname === '/upload/image') {
      stats.uploadCalls++;
      await readBody();
      return json({ name: 'lumora-uploaded.png' });
    }
    if (url.pathname === '/prompt') {
      stats.promptCalls++;
      const body = JSON.parse((await readBody()).toString('utf8'));
      stats.lastWorkflow = body.prompt;
      const promptId = `live-job-${++jobCounter}`;
      // The fixture accepts the request but optionally withholds the response.
      // This models the real crash window between upstream accept and durable ID.
      if (holdPromptResponse) await new Promise(resolve => { releasePromptResponse = resolve; });
      if (res.destroyed) return;
      return json({ prompt_id: promptId });
    }
    if (url.pathname === '/queue' && req.method === 'GET') {
      return json(unrelatedRunning ? { queue_running: [['1', 'qa-unrelated-job']], queue_pending: [['2', `live-job-${jobCounter}`]] } : { queue_running: [['1', `live-job-${jobCounter}`]], queue_pending: [] });
    }
    if (url.pathname === '/queue' && req.method === 'POST') {
      const body = JSON.parse((await readBody()).toString('utf8'));
      if (Array.isArray(body.delete)) stats.cancelDeletes.push(...body.delete);
      return json({});
    }
    if (url.pathname === '/interrupt') {
      stats.interrupts++;
      return json({});
    }
    if (url.pathname.startsWith('/history/')) {
      const pid = url.pathname.split('/').pop();
      if (!completeNow) return json({});
      return json({
        [pid]: {
          status: { status_str: 'success', completed: true },
          outputs: { '7': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } },
        },
      });
    }
    if (url.pathname === '/view') {
      return res.writeHead(200, { 'content-type': 'image/png' }).end(png);
    }
    return json({}, 404);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  app.migrate();
  await app.start({ LUMORA_CHAT_MODE: 'mock', LUMORA_IMAGE_MODE: 'live', COMFYUI_URL: origin });
  assert.equal((await guest.request('/api/me')).status, 200);
});

afterEach(async () => {
  // Let any waiting double finish even if an earlier assertion failed.
  completeNow = true;
  holdPromptResponse = false;
  releasePromptResponse?.();
  try { await app.dispose(); }
  finally {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
});

const credits = async () => (await (await guest.request('/api/credits')).json()).tokensRemaining;

async function waitForExternalId(id) {
  const db = new DatabaseSync(app.storagePath, { readOnly: true });
  try {
    const lookup = db.prepare('SELECT state, external_id, credit_held, error FROM image_jobs WHERE id = ?');
    let row;
    for (let i = 0; i < 40; i++) {
      row = lookup.get(id);
      assert.notEqual(row?.state, 'failed', row?.error);
      if (row?.external_id) {
        assert.equal(row.state, 'processing');
        assert.equal(row.credit_held, 1);
        return row.external_id;
      }
      await delay(50);
    }
    assert.fail('No durable external_id before deadline; state=' + row?.state);
  } finally { db.close(); }
}

async function waitForCompletion(id) {
  let job;
  for (let i = 0; i < 60; i++) {
    const response = await guest.request('/api/image-jobs');
    assert.equal(response.status, 200);
    job = (await response.json()).jobs.find(j => j.id === id);
    assert.notEqual(job?.status, 'failed', job?.error);
    if (job?.status === 'completed') return job;
    await delay(80);
  }
  assert.fail('Job did not complete; last status=' + job?.status + ', stage=' + job?.stage);
}

async function createSourceImage() {
  // Seed the case through the normal HTTP and PNG persistence path, not another test.
  completeNow = true;
  const response = await guest.request('/api/imagine', {
    method: 'POST', json: { prompt: 'Un faro de referencia', style_preset: 'general', seed: 42 },
  });
  assert.equal(response.status, 200);
  const created = await response.json();
  assert.equal(created.simulated, false);
  const list = await guest.request('/api/gallery');
  assert.equal(list.status, 200);
  const { images } = await list.json();
  assert.equal(images.length, 1);
  assert.equal(images[0].url, created.imageUrl);
  return images[0].id;
}

test('diagnóstico de ComfyUI detecta versión y checkpoints reales', async () => {
  const data = await (await guest.request('/api/providers?diagnose=1')).json();
  assert.equal(data.image.activeId, 'comfyui');
  assert.equal(data.image.diagnostic.ok, true);
  assert.equal(data.image.diagnostic.version, '0.3.99');
  assert.deepEqual(data.image.diagnostic.checkpoints, ['test-ckpt.safetensors']);
});

for (const [label, requestedSeed, legacy] of [
  ['automática', undefined, false],
  ['explícita 0', 0, false],
  ['explícita máxima', Number.MAX_SAFE_INTEGER, false],
  ['automática sin registro previo (legacy)', undefined, true],
  ['explícita 0 sin registro previo (legacy)', 0, true],
]) {
  test('cola live recupera external_id y semilla ' + label + ' sin duplicar /prompt', async () => {
    completeNow = false;
    const body = {
      prompt: 'Un faro costero', workflow: 'fast', style_preset: 'general',
      ...(requestedSeed === undefined ? {} : { seed: requestedSeed }),
    };
    const headers = { 'idempotency-key': 'live-recovery-key-01' };
    const submit = json => guest.request('/api/image-jobs', { method: 'POST', headers, json });
    const sub = await submit(body);
    assert.equal(sub.status, 202);
    const { id } = await sub.json();

    const externalId = await waitForExternalId(id);
    assert.equal(await credits(), 75);
    assert.equal(stats.promptCalls, 1);
    assert.equal(stats.lastWorkflow['46'], undefined); // FastPlate single-pass
    const actualSeed = stats.lastWorkflow['4'].inputs.seed;
    assert.ok(Number.isSafeInteger(actualSeed) && actualSeed >= 0);
    if (requestedSeed !== undefined) assert.equal(actualSeed, requestedSeed);

    // Check the upstream ID and the seed survived the abrupt process exit.
    await app.stop('SIGKILL');
    const db = new DatabaseSync(app.storagePath);
    try {
      const row = db.prepare('SELECT external_id, resolved_seed, input FROM image_jobs WHERE id = ?').get(id);
      assert.equal(row.external_id, externalId);
      assert.equal(row.resolved_seed, actualSeed);
      assert.equal(JSON.parse(row.input).seed, requestedSeed); // idempotency request stays unchanged
      // The legacy case represents a job created before migration 004.
      if (legacy) db.prepare('UPDATE image_jobs SET resolved_seed = NULL WHERE id = ?').run(id);
      const expired = db.prepare(`
        UPDATE image_jobs SET lease_until = 0
        WHERE id = ? AND state = 'processing' AND external_id = ? AND credit_held = 1
      `).run(id, externalId);
      assert.equal(expired.changes, 1, 'The same held job must survive an abrupt stop');
    } finally { db.close(); }
    completeNow = true;
    const overrides = { LUMORA_CHAT_MODE: 'mock', LUMORA_IMAGE_MODE: 'live', COMFYUI_URL: origin };
    await app.start(overrides);

    const completed = await waitForCompletion(id);
    assert.equal(completed.externalId, externalId);
    assert.equal(completed.simulated, false);
    assert.equal(completed.progress, 100);
    const expected = legacy ? requestedSeed ?? null : actualSeed;
    assert.equal(completed.result.seed, expected, 'Recovered seed must represent the submitted graph');
    assert.equal(completed.parameters.seed, requestedSeed);
    assert.equal(completed.result.promptId, externalId);
    assert.equal(stats.promptCalls, 1);
    assert.equal(await credits(), 75);

    const same = await submit(body);
    assert.equal(same.status, 202);
    assert.equal((await same.json()).id, id);
    assert.equal((await submit({ ...body, seed: requestedSeed === 0 ? 1 : 0 })).status, 409);
    assert.equal(stats.promptCalls, 1);

    // A second restart must preserve the gallery metadata and charge exactly once.
    await app.stop();
    await app.start(overrides);
    const galleryResponse = await guest.request('/api/gallery');
    assert.equal(galleryResponse.status, 200);
    const { images } = await galleryResponse.json();
    assert.equal(images.length, 1);
    assert.equal(images[0].url, completed.imageUrl);
    assert.equal(images[0].metadata.parameters.seed, requestedSeed);
    assert.equal(images[0].metadata.result.seed, expected);
    assert.equal(images[0].metadata.result.promptId, externalId);
    const rendered = await guest.request(images[0].url);
    assert.equal(rendered.status, 200);
    assert.ok(Buffer.from(await rendered.arrayBuffer()).equals(png));
    assert.equal(await credits(), 75);
    assert.equal(stats.promptCalls, 1);
  });
}

test('cancelación en cola live elimina solo su ID, nunca interrumpe el motor compartido y reembolsa crédito', async () => {
  assert.equal(await credits(), 100);
  await createSourceImage();
  assert.equal(await credits(), 75);
  completeNow = false;
  unrelatedRunning = true;
  const sub = await guest.request('/api/image-jobs', {
    method: 'POST',
    headers: { 'idempotency-key': 'live-cancel-key-0002' },
    json: { prompt: 'Un bosque en niebla', style_preset: 'default' },
  });
  assert.equal(sub.status, 202);
  const { id } = await sub.json();

  const extId = await waitForExternalId(id);
  assert.equal(await credits(), 50);

  const cancel = await guest.request('/api/image-jobs?id=' + id, { method: 'DELETE' });
  assert.equal(cancel.status, 200);
  assert.deepEqual(stats.cancelDeletes, [extId]);
  assert.equal(stats.interrupts, 0);
  assert.equal(await credits(), 75);
  const repeat = await guest.request('/api/image-jobs?id=' + id, { method: 'DELETE' });
  assert.equal(repeat.status, 404);
  assert.equal(await credits(), 75); // never refund the same hold twice
});

test('img2img sube la imagen de origen via /upload/image e inyecta el nombre en el nodo LoadImage', async () => {
  const sourceId = await createSourceImage();
  const prevUploads = stats.uploadCalls;

  const sub = await guest.request('/api/image-jobs', {
    method: 'POST',
    headers: { 'idempotency-key': 'live-img2img-key-003' },
    json: {
      prompt: 'Refinar iluminación del faro',
      operation: 'img2img',
      workflow: 'img2img',
      source_image_id: sourceId,
      denoise: 0.45,
      style_preset: 'general',
    },
  });
  assert.equal(sub.status, 202);
  const { id } = await sub.json();

  const doneJob = await waitForCompletion(id);
  assert.equal(doneJob.simulated, false);
  assert.equal(doneJob.result.seed, stats.lastWorkflow['4'].inputs.seed);
  assert.ok(stats.uploadCalls > prevUploads);
  assert.equal(stats.lastWorkflow['2']?.class_type, 'LoadImage');
  assert.equal(stats.lastWorkflow['2']?.inputs?.image, 'lumora-uploaded.png');
  assert.equal(stats.lastWorkflow['4']?.inputs?.denoise, 0.45);
});


async function waitForFailedJob(id) {
  let job;
  for (let i = 0; i < 60; i++) {
    const response = await guest.request('/api/image-jobs');
    assert.equal(response.status, 200);
    job = (await response.json()).jobs.find(j => j.id === id);
    if (job?.status === 'failed') return job;
    assert.notEqual(job?.status, 'completed');
    await delay(80);
  }
  assert.fail('Expected terminal failure; last status=' + job?.status);
}

test('un trabajo mock persistido nunca usa el proveedor live, incluso con saldo agotado', async () => {
  const db = new DatabaseSync(app.storagePath);
  const now = Date.now();
  const id = 'qa-mock-recovery-fixture';
  try {
    const owner = db.prepare('SELECT MIN(id) AS id FROM principals').get().id;
    db.prepare('INSERT INTO credits VALUES (?,?,?) ON CONFLICT(principal_id) DO UPDATE SET balance=excluded.balance, period=excluded.period')
      .run(owner, Math.floor((now - 8 * 3_600_000) / 86_400_000), 0);
    db.prepare("INSERT INTO image_jobs (id,principal_id,request_key,input,state,created_ms,updated_ms,provider,progress,stage) VALUES (?,?,?,?,'pending',?,?,'mock',0,'queued')")
      .run(id, owner, 'qa-mock-recovery-key', JSON.stringify({prompt:'Paisaje de prueba',workflow:'fast',style_preset:'general',seed:42}), now, now);
  } finally { db.close(); }
  // A mistakenly dispatched upstream generation would complete immediately.
  completeNow = true;
  const failed = await waitForFailedJob(id);
  assert.match(failed.error, /proveedor de imágenes cambió/);
  assert.equal(failed.provider, 'mock');
  assert.equal(stats.promptCalls, 0);
  assert.equal(await credits(), 0);
  assert.equal((await (await guest.request('/api/gallery')).json()).images.length, 0);
});

test('recuperar un trabajo live con modo mock falla y devuelve exactamente una reserva', async () => {
  const sub = await guest.request('/api/image-jobs', {method:'POST', headers:{'idempotency-key':'qa-live-mode-switch'}, json:{prompt:'Paisaje de prueba',workflow:'fast'}});
  assert.equal(sub.status, 202);
  const {id} = await sub.json();
  await waitForExternalId(id);
  assert.equal(await credits(), 75);
  assert.equal(stats.promptCalls, 1);
  await app.stop('SIGKILL'); // isolated crash fixture: no user or provider state
  const db = new DatabaseSync(app.storagePath);
  try { db.prepare('UPDATE image_jobs SET lease_until = 0 WHERE id = ?').run(id); }
  finally { db.close(); }
  await app.start({LUMORA_CHAT_MODE:'mock',LUMORA_IMAGE_MODE:'mock',COMFYUI_URL:origin});
  const failed = await waitForFailedJob(id);
  assert.match(failed.error, /proveedor de imágenes cambió/);
  assert.equal(failed.provider, 'comfyui');
  assert.equal(stats.promptCalls, 1);
  assert.equal(await credits(), 100);
  assert.equal((await (await guest.request('/api/gallery')).json()).images.length, 0);
  assert.equal((await guest.request('/api/image-jobs?id=' + id,{method:'DELETE'})).status,404);
  assert.equal(await credits(),100);
});


test('caída tras aceptar /prompt y antes de guardar external_id: no reenvía ni cobra dos veces', async () => {
  holdPromptResponse = true;
  const body = { prompt: 'Paisaje de prueba', workflow: 'fast', style_preset: 'general', seed: 0 };
  const headers = { 'idempotency-key': 'qa-preid-crash-key-001' };
  const submitted = await guest.request('/api/image-jobs', {method:'POST', headers, json:body});
  assert.equal(submitted.status, 202);
  const {id} = await submitted.json();
  // Wait only until the fixture has accepted the request and is blocking ACK.
  for (let i=0; i<80 && !releasePromptResponse; i++) await delay(50);
  assert.ok(releasePromptResponse, 'fixture accepted /prompt before crash');
  assert.equal(stats.promptCalls,1);
  assert.equal(stats.lastWorkflow['4'].inputs.seed,0);
  const dbBefore = new DatabaseSync(app.storagePath,{readOnly:true});
  try {
    const row = dbBefore.prepare('SELECT state,stage,credit_held,credit_cost,external_id,resolved_seed FROM image_jobs WHERE id=?').get(id);
    assert.equal(row.state,'processing');
    assert.equal(row.stage,'submitting');
    assert.equal(row.credit_held,1);
    assert.equal(row.credit_cost,25);
    assert.equal(row.external_id,null);
    assert.equal(row.resolved_seed,null);
  } finally { dbBefore.close(); }
  assert.equal(await credits(),75);
  await app.stop('SIGKILL'); // isolated test process, no real provider or user data
  holdPromptResponse = false;
  releasePromptResponse(); // original response can no longer be delivered
  completeNow = true; // if a bug resubmits, the fixture would complete it
  const dbAfter = new DatabaseSync(app.storagePath);
  try { dbAfter.prepare('UPDATE image_jobs SET lease_until=0 WHERE id=?').run(id); }
  finally { dbAfter.close(); }
  const overrides = { LUMORA_CHAT_MODE:'mock',LUMORA_IMAGE_MODE:'live',COMFYUI_URL:origin };
  await app.start(overrides);
  const failed = await waitForFailedJob(id);
  assert.match(failed.error,/No se pudo confirmar el envío anterior/);
  assert.equal(failed.externalId,null);
  assert.equal(stats.promptCalls,1,'no second upstream dispatch after uncertain acceptance');
  assert.equal(await credits(),100);
  assert.equal((await (await guest.request('/api/gallery')).json()).images.length,0);
  const same = await guest.request('/api/image-jobs',{method:'POST',headers,json:body});
  assert.equal(same.status,202);
  assert.equal((await same.json()).id,id);
  assert.equal((await guest.request('/api/image-jobs?id='+id,{method:'DELETE'})).status,404);
  await app.stop();
  await app.start(overrides);
  const finalJob = (await (await guest.request('/api/image-jobs')).json()).jobs.find(j=>j.id===id);
  assert.equal(finalJob.status,'failed');
  assert.equal(await credits(),100);
  assert.equal(stats.promptCalls,1);
  assert.equal((await (await guest.request('/api/gallery')).json()).images.length,0);
});
