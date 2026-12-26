import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import sharp from 'sharp';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const guest = app.client();
const fixtureCalls = { chat: [], prompt: [], history: 0, view: [] };
let server, origin;
let engineMode = 'success';
let chatMode = 'success';

before(async () => {
  const png = await sharp({ create: { width: 2048, height: 2048, channels: 3, background: '#14253b' } }).png().toBuffer();
  server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = async () => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    };
    const json = (value, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    switch (url.pathname) {
      case '/openrouter':
        fixtureCalls.chat.push({ body: await body(), tokenIsFixture: req.headers.authorization === 'Bearer fixture-only' });
        if (chatMode === 'timeout') return; // The app aborts the pending request.
        if (chatMode === 'rate-limit') return json({ detail: 'fixture-private-detail' }, 429);
        if (chatMode === 'bad-output') return json({ choices: [] });
        return json({ choices: [{ message: { content: 'Respuesta del doble local.' } }] });
      case '/system_stats':
        if (engineMode === 'unavailable') return json({}, 503);
        return json({ system: { comfyui_version: 'fixture' }, devices: [] });
      case '/prompt':
        fixtureCalls.prompt.push(await body());
        return json({ prompt_id: 'fixture-job-01' });
      case '/history/fixture-job-01':
        fixtureCalls.history++;
        if (fixtureCalls.history === 1) return json({});
        return json({ 'fixture-job-01': engineMode === 'failed'
          ? { status: { status_str: 'error', completed: true }, outputs: {} }
          : { status: { status_str: 'success', completed: true },
              outputs: { '7': { images: [{ filename: 'result a.png', subfolder: 'test', type: 'output' }] } } } });
      case '/view':
        fixtureCalls.view.push(Object.fromEntries(url.searchParams));
        if (engineMode === 'bad-image') return res.writeHead(200).end('not a PNG');
        return res.writeHead(200, { 'content-type': 'image/png' }).end(png);
      default:
        return json({}, 404);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  app.migrate();
  await app.start({
    LUMORA_CHAT_MODE: 'live', LUMORA_IMAGE_MODE: 'live',
    OPENROUTER_API_KEY: 'fixture-only', OPENROUTER_MODEL: 'test/model',
    COMFYUI_URL: origin, LUMORA_TEST_PROVIDER_ORIGIN: origin,
  }, './tests/support/provider-preload.mjs');
  assert.equal((await guest.request('/api/me')).status, 200);
});

after(async () => {
  try {
    await app.dispose();
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
});

const post = (path, json) => guest.request(path, { method: 'POST', json });
const balance = async () => (await (await guest.request('/api/credits')).json()).tokensRemaining;

test('OpenRouter envía el modelo, autentica y entrega el contexto persistido', async () => {
  const first = await post('/api/chat', { message: 'A lake' });
  assert.equal(first.status, 200);
  const reply = await first.json();
  assert.equal(reply.simulated, false);
  assert.equal(reply.message, 'Respuesta del doble local.');
  assert.equal((await post('/api/chat', { message: 'At dawn', conversationId: reply.conversationId })).status, 200);
  const captured = fixtureCalls.chat[1];
  assert.equal(captured.tokenIsFixture, true);
  assert.equal(captured.body.model, 'test/model');
  assert.deepEqual(captured.body.messages.slice(1).map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(captured.body.messages[0].role, 'system');
  assert.equal(await balance(), 80);
});

test('OpenRouter distingue fallo de contrato, saturacion y timeout, y reembolsa', async () => {
  for (const [mode, status, code] of [
    ['bad-output', 502, 'provider_response'],
    ['rate-limit', 503, 'provider_unavailable'],
    ['timeout', 504, 'provider_timeout'],
  ]) {
    chatMode = mode;
    const failure = await post('/api/chat', { message: 'A lake' });
    assert.equal(failure.status, status);
    const error = await failure.json();
    assert.equal(error.code, code);
    assert.doesNotMatch(error.error, /fixture-private-detail|fixture-only/);
    assert.equal(await balance(), 80);
  }
  chatMode = 'success';
});

test('ComfyUI procesa el grafo, lee el nodo SaveImage y entrega dimensiones del PNG', async () => {
  const health = await (await guest.request('/api/comfyui')).json();
  assert.equal(health.status, 'ready');
  const response = await post('/api/imagine', { prompt: 'A lake', style_preset: 'general', seed: 42 });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.simulated, false);
  assert.equal(result.size, '2048x2048');
  assert.equal(result.seed, 42);
  const graph = fixtureCalls.prompt[0].prompt;
  assert.equal(graph['111'], undefined);
  assert.deepEqual(graph['4'].inputs.model, ['1', 0]);
  assert.deepEqual(graph['95'].inputs.clip, ['1', 1]);
  assert.equal(graph['4'].inputs.seed, 42);
  assert.equal(graph['108'].inputs.width, 1024);
  assert.equal(graph['95'].inputs.text, 'A lake');
  assert.ok(fixtureCalls.history >= 2);
  assert.deepEqual(fixtureCalls.view[0], { filename: 'result a.png', subfolder: 'test', type: 'output' });
  const image = await guest.request(result.imageUrl);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal((await image.arrayBuffer()).byteLength > 0, true);
  assert.equal(await balance(), 55);
});

test('ComfyUI distingue servicio caído, trabajo fallido e imagen no válida', async () => {
  engineMode = 'unavailable';
  const unavailable = await (await guest.request('/api/comfyui')).json();
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.reachable, false);
  assert.equal((await post('/api/imagine', { prompt: 'A lake' })).status, 503);
  engineMode = 'failed';
  const count = fixtureCalls.view.length;
  assert.equal((await post('/api/imagine', { prompt: 'A lake', style_preset: 'anime' })).status, 502);
  assert.equal(fixtureCalls.view.length, count);
  assert.equal(fixtureCalls.prompt[1].prompt['111'].inputs.lora_name, 'add-detail-xl.safetensors');
  engineMode = 'bad-image';
  const failed = await post('/api/imagine', { prompt: 'A lake' });
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).code, 'provider_response');
  assert.equal(await balance(), 55);
});

test('la configuracion de chat y de imagen es independiente y la URL externa se rechaza', async () => {
  await app.stop();
  await app.start({ LUMORA_AI_MODE: 'live', LUMORA_CHAT_MODE: 'mock', LUMORA_IMAGE_MODE: 'live', COMFYUI_URL: 'http://example.test' });
  const health = await (await guest.request('/api/comfyui')).json();
  assert.equal(health.status, 'misconfigured');
  assert.equal((await post('/api/imagine', { prompt: 'A lake' })).status, 503);
  const chat = await post('/api/chat', { message: 'A lake' });
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).simulated, true);
});
