import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const alice = app.client();
const bob = app.client();

before(async () => {
  app.migrate();
  await app.start();
  assert.equal((await alice.request('/api/me')).status, 200);
  assert.equal((await bob.request('/api/me')).status, 200);
});

after(() => app.dispose());

async function readSSE(response) {
  const raw = await response.text();
  const events = [];
  for (const block of raw.split('\n\n')) {
    if (!block.trim()) continue;
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (data) events.push({ event, data: JSON.parse(data) });
  }
  return events;
}

test('streaming SSE entrega meta, deltas y done, y persiste el turno en SQLite', async () => {
  const res = await alice.request('/api/chat', {
    method: 'POST',
    json: { message: 'Hola en streaming', stream: true, mode: 'general' },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
  const events = await readSSE(res);
  assert.equal(events[0].event, 'meta');
  assert.ok(events.some(e => e.event === 'delta'));
  const done = events.find(e => e.event === 'done');
  assert.ok(done);
  assert.equal(done.data.simulated, true);
  assert.equal(done.data.tokensRemaining, 90);
  assert.ok(done.data.conversationId > 0);
  assert.ok(done.data.assistantMessageId > 0);
});

test('búsqueda, fijado, archivo, carpeta, renombrado y aislamiento de conversaciones', async () => {
  const created = await (await alice.request('/api/chat', {
    method: 'POST',
    json: { message: 'Plan de arquitectura espacial', mode: 'creative' },
  })).json();
  const cid = created.conversationId;

  const patch = await alice.request('/api/conversations', {
    method: 'PATCH',
    json: { id: cid, title: 'Misión Lunar', pinned: true, folder: 'Ciencia' },
  });
  assert.equal(patch.status, 200);
  assert.equal((await patch.json()).conversation.title, 'Misión Lunar');

  // Bob cannot patch Alice's conversation
  assert.equal((await bob.request('/api/conversations', {
    method: 'PATCH',
    json: { id: cid, title: 'Robada' },
  })).status, 404);

  const search = await (await alice.request('/api/conversations?summary=1&q=Lunar&pinned=1')).json();
  assert.equal(search.conversations.length, 1);
  assert.equal(search.conversations[0].id, cid);
  assert.ok(search.folders.includes('Ciencia'));

  // Archive and verify exclusion from active list
  assert.equal((await alice.request('/api/conversations', {
    method: 'PATCH',
    json: { id: cid, archived: true },
  })).status, 200);
  const activeList = await (await alice.request('/api/conversations?summary=1&archived=0')).json();
  assert.equal(activeList.conversations.some(c => c.id === cid), false);
  const archivedList = await (await alice.request('/api/conversations?summary=1&archived=1')).json();
  assert.equal(archivedList.conversations.some(c => c.id === cid), true);
});

test('edición in-place, regeneración, exportación JSON/MD e importación', async () => {
  const turn = await (await alice.request('/api/chat', {
    method: 'POST',
    json: { message: 'Idea inicial de cuento', mode: 'general' },
  })).json();

  // In-place user edit
  const edited = await alice.request('/api/conversations/messages', {
    method: 'PATCH',
    json: { conversationId: turn.conversationId, messageId: turn.userMessageId, content: 'Idea editada' },
  });
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).message.content, 'Idea editada');

  // Regenerate assistant turn
  const regen = await alice.request('/api/chat/regenerate', {
    method: 'POST',
    json: { conversationId: turn.conversationId, messageId: turn.assistantMessageId },
  });
  assert.equal(regen.status, 200);
  const regenData = await regen.json();
  assert.equal(regenData.simulated, true);

  // Export JSON & Markdown
  const expJsonRes = await alice.request(`/api/conversations/export?id=${turn.conversationId}&format=json`);
  assert.equal(expJsonRes.status, 200);
  const exported = await expJsonRes.json();
  assert.equal(exported.conversations.length, 1);
  assert.equal(exported.conversations[0].messages[0].content, 'Idea editada');

  const expMd = await (await alice.request(`/api/conversations/export?id=${turn.conversationId}&format=md`)).text();
  assert.match(expMd, /Idea editada/);

  // Import into Bob's isolated workspace
  const imp = await bob.request('/api/conversations/import', {
    method: 'POST',
    json: { conversations: exported.conversations },
  });
  assert.equal(imp.status, 201);
  const bobList = await (await bob.request('/api/conversations?summary=1')).json();
  assert.equal(bobList.conversations.length, 1);
});

test('adjuntos de texto e imagen se validan, aíslan por propietario y vinculan al chat', async () => {
  const origin = (await alice.request('/api/me')).url.split('/api/')[0];
  const textForm = new FormData();
  textForm.append('file', new Blob(['Contenido de referencia'], { type: 'text/plain' }), 'notas.md');
  const txtRes = await fetch(origin + '/api/attachments', {
    method: 'POST',
    headers: { cookie: Array.from(alice.cookies.values()).join('; '), origin },
    body: textForm,
  });
  assert.equal(txtRes.status, 201);
  const { attachment: txtAtt } = await txtRes.json();
  assert.equal(txtAtt.kind, 'text');
  assert.equal((await alice.request(txtAtt.url)).status, 200);
  assert.equal((await bob.request(txtAtt.url)).status, 404);

  const imgBuf = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#335588' } }).png().toBuffer();
  const imgForm = new FormData();
  imgForm.append('file', new Blob([imgBuf], { type: 'image/png' }), 'muestra.png');
  const imgRes = await fetch(origin + '/api/attachments', {
    method: 'POST',
    headers: { cookie: Array.from(alice.cookies.values()).join('; '), origin },
    body: imgForm,
  });
  assert.equal(imgRes.status, 201);
  const { attachment: imgAtt } = await imgRes.json();
  assert.equal(imgAtt.kind, 'image');

  const sendWithAtt = await alice.request('/api/chat', {
    method: 'POST',
    json: { message: 'Analiza los adjuntos', attachmentIds: [txtAtt.id, imgAtt.id] },
  });
  assert.equal(sendWithAtt.status, 200);
  const convId = (await sendWithAtt.json()).conversationId;
  const msgs = await (await alice.request(`/api/conversations/messages?id=${convId}`)).json();
  assert.equal(msgs.messages[0].attachments.length, 2);
});

test('streaming live SSE/NDJSON funciona y abortar a mitad reembolsa créditos sin guardar turno', async t => {
  const liveApp = localApp();
  let upstreamAborted = false;
  let stallStream = false;
  const server = createServer(async (req, res) => {
    for await (const _ of req) {}
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write('data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n');
      if (stallStream) {
        res.on('close', () => { if (!res.writableEnded) upstreamAborted = true; });
        await delay(5000).catch(() => undefined);
        res.end();
        return;
      }
      await delay(10);
      res.write('data: {"choices":[{"delta":{"content":"SSE"},"finish_reason":"stop"}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (req.url === '/api/chat') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(JSON.stringify({ message: { content: 'Hola ' }, done: false }) + '\n');
      await delay(10);
      res.write(JSON.stringify({ message: { content: 'Ollama' }, done: true }) + '\n');
      res.end();
      return;
    }
    res.writeHead(404).end('{}');
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;

  t.after(async () => {
    await liveApp.dispose();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  liveApp.migrate();
  const client = liveApp.client();

  // 1. Live OpenAI-compatible SSE streaming
  await liveApp.start({
    LUMORA_CHAT_MODE: 'live',
    LUMORA_CHAT_PROVIDER: 'openai-compatible',
    LOCAL_CHAT_URL: origin + '/v1',
    LOCAL_CHAT_MODEL: 'fixture-stream',
  });
  assert.equal((await client.request('/api/me')).status, 200);
  const sseRes = await client.request('/api/chat', { method: 'POST', json: { message: 'Stream OpenAI', stream: true } });
  assert.equal(sseRes.status, 200);
  const sseEvents = await readSSE(sseRes);
  const sseDone = sseEvents.find(e => e.event === 'done');
  assert.ok(sseDone);
  assert.equal(sseDone.data.message, 'Hola SSE');
  assert.equal(sseDone.data.simulated, false);
  assert.equal(sseDone.data.tokensRemaining, 90);

  // 2. Mid-flight client abort refunds credit and does not persist turn
  stallStream = true;
  const controller = new AbortController();
  const abortedFetch = fetch(sseRes.url, {
    method: 'POST',
    signal: controller.signal,
    headers: {
      'content-type': 'application/json',
      cookie: Array.from(client.cookies.values()).join('; '),
      origin: new URL(sseRes.url).origin,
    },
    body: JSON.stringify({ message: 'Cancelado a mitad', stream: true }),
  });
  const activeRes = await abortedFetch;
  const reader = activeRes.body.getReader();
  const firstChunk = await reader.read();
  assert.match(new TextDecoder().decode(firstChunk.value), /Hola|meta/);
  controller.abort();
  await reader.cancel().catch(() => undefined);

  // Wait briefly for server cleanup & refund
  for (let i = 0; i < 30; i++) {
    const credits = await (await client.request('/api/credits')).json();
    if (credits.tokensRemaining === 90) break;
    await delay(50);
  }
  const afterAbortCredits = await (await client.request('/api/credits')).json();
  assert.equal(afterAbortCredits.tokensRemaining, 90);
  const convsAfterAbort = await (await client.request('/api/conversations?summary=1')).json();
  assert.equal(convsAfterAbort.conversations.length, 1);
  assert.equal(upstreamAborted, true);

  // 3. Live Ollama NDJSON streaming
  stallStream = false;
  await liveApp.stop();
  await liveApp.start({
    LUMORA_CHAT_MODE: 'live',
    LUMORA_CHAT_PROVIDER: 'ollama',
    LOCAL_CHAT_URL: origin,
    LOCAL_CHAT_MODEL: 'fixture-ollama',
  });
  const ollamaRes = await client.request('/api/chat', { method: 'POST', json: { message: 'Stream Ollama', stream: true } });
  assert.equal(ollamaRes.status, 200);
  const ollamaEvents = await readSSE(ollamaRes);
  const ollamaDone = ollamaEvents.find(e => e.event === 'done');
  assert.ok(ollamaDone);
  assert.equal(ollamaDone.data.message, 'Hola Ollama');
  assert.equal(ollamaDone.data.simulated, false);
  assert.equal(ollamaDone.data.tokensRemaining, 80);
});

for (const [provider, failure, tail] of [
  ['openai-compatible', 'EOF', ''],
  ['ollama', 'EOF', ''],
  ['openai-compatible', 'error antes del cierre', 'data: {"error":{"message":"failed"}}\n\ndata: [DONE]\n\n'],
  ['openai-compatible', 'JSON roto', 'data: {"choices":\n\ndata: [DONE]\n\n'],
  ['ollama', 'error al cerrar', '{"error":"failed","done":true}\n'],
]) {
  test('GP-QA-001 · ' + failure + ' de ' + provider + ' revierte el turno', async t => {
    const instance = localApp();
    const sse = provider === 'openai-compatible';
    const server = createServer(async (req, res) => {
      for await (const _ of req) {}
      res.setHeader('content-type', sse ? 'text/event-stream' : 'application/x-ndjson');
      res.end((sse ? 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'
        : '{"message":{"content":"partial"},"done":false}\n') + tail);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await instance.dispose();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    });
    instance.migrate();
    await instance.start({
      LUMORA_CHAT_MODE: 'live', LUMORA_CHAT_PROVIDER: provider,
      LOCAL_CHAT_URL: 'http://127.0.0.1:' + server.address().port + (sse ? '/v1' : ''),
      LOCAL_CHAT_MODEL: 'fixture-stream',
    });
    const client = instance.client();
    await client.request('/api/me');
    const balance = async () => (await (await client.request('/api/credits')).json()).tokensRemaining;
    const before = await balance();
    const events = await readSSE(await client.request('/api/chat', {
      method: 'POST', json: { message: 'Interrupted', stream: true },
    }));
    assert.ok(events.some(e => e.event === 'delta'));
    const { conversations } = await (await client.request('/api/conversations?summary=1')).json();
    assert.deepEqual([events.at(-1).event, await balance(), conversations.length], ['error', before, 0]);
  });
}
