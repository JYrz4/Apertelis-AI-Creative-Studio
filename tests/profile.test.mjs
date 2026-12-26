import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localApp } from './support/local-app.mjs';

test('el nombre de la cuenta persiste sin modificar el saldo ni la identidad del invitado', async t => {
  const app = localApp();
  t.after(() => app.dispose());
  app.migrate();
  await app.start();
  const client = app.client();
  const me = async () => (await (await client.request('/api/me')).json()).user;
  const rename = (name, expectedUserId) => client.request('/api/me', {
    method: 'PATCH', json: { name, expectedUserId },
  });

  assert.equal((await rename('Nube', 'guest')).status, 401);
  assert.equal((await me()).chatSimulated, true);
  assert.equal((await rename('Nube', 'guest')).status, 403);
  const credentials = { email: 'perfil@example.test', password: 'Perfil-demo-1234' };
  const submit = (route, json) => client.request('/api/auth/' + route, { method: 'POST', json });
  assert.equal((await submit('register', { name: 'Luz', ...credentials })).status, 201);
  assert.equal((await submit('login', credentials)).status, 200);
  assert.equal((await client.request('/api/chat', { method: 'POST', json: { message: 'Un parque' } })).status, 200);
  const user = await me();
  assert.equal(user.tokens, 990);
  for (const invalid of ['    ', 'x'.repeat(81), null]) {
    assert.equal((await rename(invalid, user.id)).status, 400);
  }
  assert.equal((await rename('Otra pestaña', 'guest')).status, 409);
  assert.equal((await me()).name, 'Luz');
  const response = await rename('  Río de luz   ', user.id);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { name: 'Río de luz' });
  await app.stop();
  await app.start();
  const restored = await me();
  assert.equal(restored.name, 'Río de luz');
  assert.equal(restored.email, user.email);
  assert.equal(restored.tokens, 990);
  assert.equal(restored.plan, user.plan);
  assert.equal((await submit('logout')).status, 200);
  const guest = await me();
  assert.equal(guest.name, 'Invitado');
  assert.equal(guest.tokens, 100);
  assert.equal((await submit('login', credentials)).status, 200);
  assert.equal((await me()).name, 'Río de luz');
});
