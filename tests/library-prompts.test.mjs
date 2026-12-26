import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { localApp } from './support/local-app.mjs';

const app = localApp();
const ada = app.client();
const bruno = app.client();

before(async () => {
  app.migrate();
  await app.start({ GROQ_API_KEY: 'gsk_super_secret_should_never_leak' });
  assert.equal((await ada.request('/api/me')).status, 200);
  assert.equal((await bruno.request('/api/me')).status, 200);
});

after(() => app.dispose());

test('cabeceras de seguridad CSP y nosniff presentes en respuestas', async () => {
  const res = await ada.request('/');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.match(res.headers.get('referrer-policy') ?? '', /strict-origin-when-cross-origin/);
});

test('/api/providers nunca filtra valores de claves API y reporta solo presencia', async () => {
  const res = await ada.request('/api/providers?diagnose=1');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /gsk_super_secret_should_never_leak/);
  const json = JSON.parse(text);
  const groqEntry = json.environment.find(e => e.key === 'GROQ_API_KEY');
  assert.equal(groqEntry.set, true);
  assert.equal(groqEntry.value, undefined);
  assert.equal(json.chat.simulated, true);
  assert.equal(json.image.simulated, true);
});

test('plantillas de prompts CRUD, importación y aislamiento por propietario', async () => {
  const createdRes = await ada.request('/api/prompts', {
    method: 'POST',
    json: { title: 'Retrato editorial', category: 'imagine', prompt: 'Editorial portrait in soft window light', tags: ['retrato'] },
  });
  assert.equal(createdRes.status, 201);
  const { prompt } = await createdRes.json();

  assert.equal((await (await bruno.request('/api/prompts')).json()).prompts.length, 0);
  assert.equal((await bruno.request('/api/prompts', { method: 'PATCH', json: { id: prompt.id, favorite: true } })).status, 404);
  assert.equal((await bruno.request('/api/prompts?id=' + prompt.id, { method: 'DELETE' })).status, 404);

  const patched = await ada.request('/api/prompts', {
    method: 'PATCH',
    json: { id: prompt.id, favorite: true, incrementUse: true },
  });
  assert.equal(patched.status, 200);
  const updated = (await patched.json()).prompt;
  assert.equal(updated.favorite, true);
  assert.equal(updated.useCount, 1);

  assert.equal((await ada.request('/api/prompts?id=' + prompt.id, { method: 'DELETE' })).status, 200);
});

test('galería admite etiquetas, eliminación segura y logout-all revoca todas las sesiones', async () => {
  const img = await (await ada.request('/api/imagine', { method: 'POST', json: { prompt: 'Un jardín zen' } })).json();
  const id = img.imageUrl.split('/').pop();
  const tagRes = await ada.request('/api/gallery', {
    method: 'PATCH',
    json: { id, tags: ['zen', 'jardin', 'zen'] },
  });
  assert.equal(tagRes.status, 200);
  const gallery = await (await ada.request('/api/gallery')).json();
  assert.deepEqual(gallery.images[0].tags, ['zen', 'jardin']);
  assert.equal((await ada.request('/api/gallery?id=' + id, { method: 'DELETE' })).status, 200);
  assert.equal((await (await ada.request('/api/gallery')).json()).images.length, 0);

  // Logout-all for registered user
  const s1 = app.client();
  const s2 = app.client();
  const creds = { email: 'multi@example.test', password: 'Multi-Session-2026!' };
  assert.equal((await s1.request('/api/auth/register', { method: 'POST', json: { name: 'Multi', ...creds } })).status, 201);
  assert.equal((await s1.request('/api/auth/login', { method: 'POST', json: creds })).status, 200);
  assert.equal((await s2.request('/api/auth/login', { method: 'POST', json: creds })).status, 200);
  assert.equal((await s1.request('/api/auth/logout-all', { method: 'POST' })).status, 200);
  assert.equal((await s2.request('/api/conversations')).status, 401);
});
