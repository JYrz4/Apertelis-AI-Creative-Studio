import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const calls = [];
let status = 200;
const upstream = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push({ path: req.url, authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
  const result = status === 200 ? { choices: [{ message: { content: 'Respuesta del doble.' } }] } : { detail: 'fixture-private-detail' };
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(result));
});

after(async () => {
  try {
    await app.dispose();
  } finally {
    if (upstream.listening) {
      upstream.closeAllConnections();
      await new Promise(resolve => upstream.close(resolve));
    }
  }
});

test('Groq es el proveedor real predeterminado y Gemini comparte el contrato y el reembolso', async () => {
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = 'http://127.0.0.1:' + upstream.address().port;
  const guest = app.client();
  const post = () => guest.request('/api/chat', { method: 'POST', json: { message: 'Hola' } });
  const balance = async () => (await (await guest.request('/api/credits')).json()).tokensRemaining;
  const overrides = { LUMORA_CHAT_MODE: 'live', LUMORA_TEST_PROVIDER_ORIGIN: origin };
  const preload = './tests/support/provider-preload.mjs';
  app.migrate();

  await app.start({ ...overrides, LUMORA_CHAT_PROVIDER: undefined, GROQ_API_KEY: 'fixture-groq', GROQ_MODEL: 'groq-fixture' }, preload);
  assert.equal((await guest.request('/api/me')).status, 200);
  assert.equal(await balance(), 100);
  assert.equal((await (await post()).json()).message, 'Respuesta del doble.');
  assert.equal(calls[0].path, '/groq');
  assert.equal(calls[0].authorization, 'Bearer fixture-groq');
  assert.equal(calls[0].body.model, 'groq-fixture');
  assert.equal(calls[0].body.max_completion_tokens, 1500);
  assert.equal(await balance(), 90);

  await app.stop();
  await app.start({ ...overrides, LUMORA_CHAT_PROVIDER: 'gemini', GEMINI_API_KEY: 'fixture-gemini', GEMINI_MODEL: 'gemini-fixture' }, preload);
  assert.equal((await post()).status, 200);
  assert.equal(calls[1].path, '/gemini');
  assert.equal(calls[1].authorization, 'Bearer fixture-gemini');
  assert.equal(calls[1].body.model, 'gemini-fixture');
  assert.equal(calls[1].body.max_tokens, 1500);

  for (const [upstreamStatus, httpStatus, code, message] of [
    [429, 503, 'provider_unavailable', /cuota/],
    [404, 502, 'provider_response', /modelo/],
    [401, 502, 'provider_response', /autorización/],
  ]) {
    status = upstreamStatus;
    const response = await post();
    assert.equal(response.status, httpStatus);
    const error = await response.json();
    assert.equal(error.code, code);
    assert.match(error.error, message);
    assert.doesNotMatch(error.error, /fixture-gemini|fixture-private-detail/);
    assert.equal(await balance(), 80);
  }
  assert.equal(calls.length, 5);
});
