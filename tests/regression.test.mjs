import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const client = () => app.client();

const ada = client();
const bruno = client();
const guest = client();
const otherGuest = client();
const password = 'Test-Lumora-2026!';
let conversationId;
let imageUrl;

async function account(browser, name) {
  const email = name.toLowerCase() + '@example.test';
  assert.equal((await browser.request('/api/auth/register', { method: 'POST', json: { name, email, password } })).status, 201);
  return browser.request('/api/auth/login', { method: 'POST', json: { email, password } });
}

const chat = (browser, json) => browser.request('/api/chat', { method: 'POST', json: { message: 'A mountain landscape', ...json } });
const credits = async browser => (await (await browser.request('/api/credits')).json()).tokensRemaining;

before(async () => {
  app.migrate();
  app.migrate();
  await app.start();
});
after(() => app.dispose());

test('sirve la interfaz y requiere una sesion en las rutas privadas', async () => {
  assert.match(await (await client().request('/')).text(), /Apertelis/);
  const anonymous = client();
  for (const path of ['/api/credits', '/api/conversations', '/api/comfyui']) {
    assert.equal((await anonymous.request(path)).status, 401);
  }
  assert.equal((await chat(anonymous)).status, 401);
  assert.equal((await anonymous.request('/api/imagine', { method: 'POST', json: { prompt: 'A lake' } })).status, 401);
});

test('crea sesiones revocables y distingue invitados', async () => {
  const login = await account(ada, 'Ada');
  assert.equal(login.status, 200);
  assert.match(login.headers.getSetCookie()[0], /HttpOnly/i);
  assert.match(login.headers.getSetCookie()[0], /SameSite=Lax/i);
  const response = await login.json();
  assert.equal(response.token, undefined);
  assert.equal(response.user.name, 'Ada');
  assert.equal((await account(bruno, 'Bruno')).status, 200);
  for (const browser of [guest, otherGuest]) {
    const me = await browser.request('/api/me');
    assert.equal((await me.json()).user.plan, 'guest');
    assert.match(me.headers.getSetCookie()[0], /HttpOnly/i);
  }
  assert.notEqual(guest.cookies.get('lumora_guest'), otherGuest.cookies.get('lumora_guest'));
  const crossSite = await ada.request('/api/auth/logout', { method: 'POST', headers: { origin: 'https://example.test' } });
  assert.equal(crossSite.status, 403);
});

test('persiste una conversacion y autoriza lectura, continuidad y borrado por propietario', async () => {
  const initial = await chat(ada, { mode: 'prompt_build' });
  assert.equal(initial.status, 200);
  const created = await initial.json();
  assert.equal(created.simulated, true);
  assert.ok(created.promptPack.positiveFinal);
  conversationId = created.conversationId;
  assert.equal((await chat(ada, { conversationId })).status, 200);
  const { conversations } = await (await ada.request('/api/conversations')).json();
  assert.equal(conversations.length, 1);
  assert.equal(conversations[0].messages.length, 4);
  assert.equal(conversations[0].mode, 'prompt_build');
  assert.equal(await credits(ada), 980);
  assert.deepEqual((await (await bruno.request('/api/conversations')).json()).conversations, []);
  assert.equal((await chat(bruno, { conversationId })).status, 404);
  assert.equal((await bruno.request('/api/conversations?id=' + conversationId, { method: 'DELETE' })).status, 404);
  assert.equal(await credits(bruno), 1000);
});

test('el saldo del invitado es atomico con solicitudes concurrentes y su historial es privado', async () => {
  const results = await Promise.all(Array.from({ length: 11 }, () => chat(guest)));
  assert.equal(results.filter(x => x.status === 200).length, 10);
  assert.equal(results.filter(x => x.status === 402).length, 1);
  assert.equal(await credits(guest), 0);
  assert.equal(await credits(otherGuest), 100);
  assert.deepEqual((await (await otherGuest.request('/api/conversations')).json()).conversations, []);
});

test('guarda y entrega un PNG simulado exclusivamente a su propietario', async () => {
  const invalid = await bruno.request('/api/imagine', { method: 'POST', json: { prompt: 'A lake', width: 9000 } });
  assert.equal(invalid.status, 400);
  const response = await bruno.request('/api/imagine', { method: 'POST', json: { prompt: 'A lake', width: 1152, height: 864 } });
  assert.equal(response.status, 200);
  const image = await response.json();
  assert.equal(image.simulated, true);
  assert.equal(image.size, '1152x864');
  assert.equal(await credits(bruno), 950);
  imageUrl = image.imageUrl;
  const png = await bruno.request(imageUrl);
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await png.arrayBuffer()).readUInt32BE(16), 1152);
  assert.equal((await ada.request(imageUrl)).status, 404);
  assert.equal((await client().request(imageUrl)).status, 401);
});

test('mantiene sesiones y datos tras reiniciar y revoca la sesion al salir', async () => {
  await app.stop();
  await app.start({ LUMORA_CHAT_MODE: 'live' }); // No hay credenciales en este proceso. La ruta devuelve error sin llamar al proveedor.
  assert.equal((await (await ada.request('/api/me')).json()).user.name, 'Ada');
  assert.equal((await (await ada.request('/api/conversations')).json()).conversations[0].messages.length, 4);
  assert.equal((await bruno.request(imageUrl)).status, 200);
  assert.equal((await chat(ada, { conversationId })).status, 503);
  assert.equal(await credits(ada), 980);
  assert.equal((await ada.request('/api/conversations?id=' + conversationId, { method: 'DELETE' })).status, 200);
  const previous = ada.cookies.get('lumora_session');
  assert.equal((await ada.request('/api/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await client().request('/api/conversations', { headers: { cookie: previous } })).status, 401);
});
