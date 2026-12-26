import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localApp } from './support/local-app.mjs';

for (const [path, json, cost] of [
  ['/api/chat', { message: 'Un parque' }, 10],
  ['/api/imagine', { prompt: 'Un parque' }, 25],
]) {
  test(path + ': la demo no pierde saldo si el proceso se interrumpe antes de guardar', async t => {
    const app = localApp();
    t.after(() => app.dispose());
    app.migrate();
    const browser = app.client();
    const request = () => browser.request(path, { method: 'POST', json });
    const read = async url => (await browser.request(url)).json();
    await app.start({}, './tests/support/interruption.mjs');
    assert.equal((await read('/api/me')).user.tokens, 100);
    await assert.rejects(request, { name: 'TypeError' });
    await app.stop();
    await app.start();
    assert.equal((await read('/api/credits')).tokensRemaining, 100);
    assert.deepEqual((await read('/api/conversations')).conversations, []);
    assert.deepEqual((await read('/api/gallery')).images, []);
    const reply = await request();
    assert.equal(reply.status, 200);
    assert.equal((await reply.json()).simulated, true);
    assert.equal((await read('/api/credits')).tokensRemaining, 100 - cost);
  });
}
