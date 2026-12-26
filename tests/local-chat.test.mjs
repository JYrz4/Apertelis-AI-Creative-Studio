import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const seen = [];
const server = createServer(async (req, res) => {
  const buffers = [];
  for await (const part of req) buffers.push(part);
  seen.push({ path: req.url, authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(buffers).toString()) });
  const reply = { content: 'Respuesta local de prueba.' };
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(req.url === '/api/chat' ? { message: reply } : { choices: [{ message: reply }] }));
});
after(async () => {
  await app.dispose();
  if (server.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('los adaptadores locales respetan contratos, loopback y exclusión de ComfyUI real', async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const guest = app.client();
  const post = () => guest.request('/api/chat', { method:'POST', json:{message:'Hola'} });
  app.migrate();
  for (const [kind,path,suffix] of [['ollama','/api/chat',''],['openai-compatible','/v1/chat/completions','/v1']]) {
    await app.start({LUMORA_CHAT_MODE:'live', LUMORA_CHAT_PROVIDER:kind, LOCAL_CHAT_MODEL:'fixture', LOCAL_CHAT_URL:base+suffix, LOCAL_CHAT_API_KEY:'fixture-local'});
    assert.equal((await guest.request('/api/me')).status,200);
    const response = await post();
    assert.equal(response.status,200);
    assert.equal((await response.json()).message,'Respuesta local de prueba.');
    const {path: actual, authorization, body} = seen.at(-1);
    assert.equal(actual,path);
    assert.equal(body.stream,false);
    assert.equal(body.model,'fixture');
    assert.equal(authorization, kind === 'ollama' ? undefined : 'Bearer fixture-local');
    if (kind === 'ollama') assert.equal(body.keep_alive,0);
    await app.stop();
  }
  await app.start({LUMORA_CHAT_MODE:'live', LUMORA_CHAT_PROVIDER:'ollama', LOCAL_CHAT_MODEL:'fixture', LOCAL_CHAT_URL:'http://example.test'});
  assert.equal((await post()).status,503);
  await app.stop();
  await app.start({LUMORA_CHAT_MODE:'live', LUMORA_CHAT_PROVIDER:'ollama', LOCAL_CHAT_MODEL:'fixture', LOCAL_CHAT_URL:base,LUMORA_IMAGE_MODE:'live'});
  assert.equal((await post()).status,503);
  const status = await (await guest.request('/api/comfyui')).json();
  assert.equal(status.status,'misconfigured');
  assert.equal(seen.length,2);
});
