import { performance } from 'node:perf_hooks';
import { localApp } from '../tests/support/local-app.mjs';

const app = localApp();
const guest = app.client();
const report = {};

async function sample(client, route, count, makeRequest = () => ({}), label = route) {
  const ms = [];
  let bytes = 0;
  let last;
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const response = await client.request(route, makeRequest(i));
    const body = await response.arrayBuffer();
    ms.push(performance.now() - start);
    if (!response.ok) throw new Error(route + ' returned ' + response.status);
    bytes += body.byteLength;
    last = new TextDecoder().decode(body);
  }
  ms.sort((a, b) => a - b);
  const at = p => Number(ms[Math.ceil(p * ms.length) - 1].toFixed(2));
  report[label] = {
    n: count,
    minMs: at(0.01),
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    maxMs: at(1),
    meanResponseBytes: Math.round(bytes / count),
  };
  return last;
}

async function sampleStreamTTFT(client, count) {
  const ttft = [];
  const total = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const response = await client.request('/api/chat', {
      method: 'POST',
      json: { message: 'Stream benchmark ' + i, stream: true },
    });
    if (!response.ok || !response.body) throw new Error('Stream failed: ' + response.status);
    const reader = response.body.getReader();
    let first = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (first === null && value?.byteLength) {
        const text = new TextDecoder().decode(value);
        if (text.includes('event: delta')) first = performance.now() - start;
      }
    }
    ttft.push(first ?? performance.now() - start);
    total.push(performance.now() - start);
  }
  ttft.sort((a, b) => a - b);
  total.sort((a, b) => a - b);
  const at = (arr, p) => Number(arr[Math.ceil(p * arr.length) - 1].toFixed(2));
  report['/api/chat (SSE stream)'] = {
    n: count,
    ttftP50Ms: at(ttft, 0.5),
    ttftP95Ms: at(ttft, 0.95),
    totalP50Ms: at(total, 0.5),
    totalP95Ms: at(total, 0.95),
  };
}

try {
  app.migrate();
  const start = performance.now();
  await app.start();
  report.startupMs = Math.round(performance.now() - start);

  const cold = performance.now();
  await (await guest.request('/')).arrayBuffer();
  report.firstPageMs = Number((performance.now() - cold).toFixed(2));

  await sample(guest, '/', 30);
  await (await guest.request('/api/me')).arrayBuffer();
  await sample(guest, '/api/credits', 30);
  await sample(guest, '/api/providers', 20);
  await sample(guest, '/api/chat', 5, i => ({ method: 'POST', json: { message: 'Chat JSON ' + i } }), '/api/chat (JSON)');
  await sampleStreamTTFT(guest, 5);
  await sample(guest, '/api/conversations?summary=1', 30);
  await sample(guest, '/api/conversations?summary=1&q=Chat', 20, undefined, '/api/conversations?q=Chat');

  const creator = app.client();
  await (await creator.request('/api/me')).arrayBuffer();
  const image = await sample(creator, '/api/imagine', 4, () => ({ method: 'POST', json: { prompt: 'A lake' } }));
  await sample(creator, '/api/gallery', 20);
  await sample(creator, '/api/prompts', 20);
  await sample(creator, JSON.parse(image).imageUrl, 30, undefined, '/api/images/[id]');

  console.log(JSON.stringify(report, null, 2));
} finally {
  await app.dispose();
}
