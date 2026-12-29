import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const cache = new Map();

function loadTs(relPath) {
  const fullPath = resolve(process.cwd(), relPath);
  if (cache.has(fullPath)) return cache.get(fullPath);
  const source = readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  cache.set(fullPath, mod.exports);
  const localRequire = (spec) => {
    if (spec === '../db' || spec.endsWith('/db')) {
      return { database: () => { throw new Error('DB disabled in unit tests'); }, transaction: fn => fn() };
    }
    if (spec.startsWith('.')) {
      const target = resolve(dirname(fullPath), spec);
      for (const candidate of [target + '.ts', target + '/index.ts', target]) {
        if (existsSync(candidate) && candidate.endsWith('.ts')) {
          return loadTs(candidate);
        }
      }
      if (existsSync(target) && target.endsWith('.mjs')) {
        return {};
      }
    }
    return require(spec);
  };
  const fn = new Function('require', 'module', 'exports', outputText);
  fn(localRequire, mod, mod.exports);
  cache.set(fullPath, mod.exports);
  return mod.exports;
}

const { validateLoopbackUrl, parseSSEData, parseNDJSONLines } = loadTs('src/lib/server/ai/transport.ts');
const { clampChatParams } = loadTs('src/lib/server/ai/contracts.ts');
const { escapeLikePattern, trimContextBudget } = loadTs('src/lib/server/repositories/conversations.ts');
const { sanitizeFilename, isAllowedTextFile } = loadTs('src/lib/server/repositories/attachments.ts');
const { detectNSFWContent } = loadTs('src/lib/server/contentFilter.ts');
const { sanitizeHref } = loadTs('src/lib/visual-data.ts');
const { trustedRequestOrigin, enforceRequestOrigin } = loadTs('src/lib/server/origin-policy.ts');

test('validateLoopbackUrl acepta loopback y rechaza SSRF, credenciales y rutas indebidas', () => {
  assert.equal(validateLoopbackUrl('http://127.0.0.1:11434', ['/'], 'Ollama').hostname, '127.0.0.1');
  assert.equal(validateLoopbackUrl('http://[::1]:1234/v1', ['/v1', '/v1/'], 'LM Studio').pathname, '/v1');
  assert.throws(() => validateLoopbackUrl('http://example.com:11434', ['/'], 'Ollama'));
  assert.throws(() => validateLoopbackUrl('http://169.254.169.254/latest/meta-data/', null, 'Meta'));
  assert.throws(() => validateLoopbackUrl('http://localhost:11434', ['/'], 'Ollama'));
  assert.throws(() => validateLoopbackUrl('http://user:pass@127.0.0.1:11434', ['/'], 'Ollama'));
  assert.throws(() => validateLoopbackUrl('http://127.0.0.1:11434/api/chat', ['/'], 'Ollama'));
  assert.throws(() => validateLoopbackUrl('file:///etc/passwd', null, 'File'));
});

test('sanitizeHref bloquea esquemas peligrosos XSS', () => {
  assert.equal(sanitizeHref('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(sanitizeHref('mailto:test@example.com'), 'mailto:test@example.com');
  assert.equal(sanitizeHref('/local/path'), '/local/path');
  assert.equal(sanitizeHref('#section'), '#section');
  assert.equal(sanitizeHref('javascript:alert(1)'), '');
  assert.equal(sanitizeHref('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeHref('//evil.example.com'), '');
});

test('clampChatParams acota valores extremos', () => {
  const clamped = clampChatParams({ temperature: 99, maxTokens: 999999, topP: -5, contextMessages: 200 });
  assert.equal(clamped.temperature, 2);
  assert.equal(clamped.maxTokens, 8192);
  assert.equal(clamped.topP, 0.05);
  assert.equal(clamped.contextMessages, 40);
  const low = clampChatParams({ temperature: -1, maxTokens: 1, contextMessages: 0 });
  assert.equal(low.temperature, 0);
  assert.equal(low.maxTokens, 64);
  assert.equal(low.contextMessages, 2);
});

test('escapeLikePattern neutraliza comodines SQL LIKE', () => {
  assert.equal(escapeLikePattern('100%_test\\a'), '100\\%\\_test\\\\a');
});

test('trimContextBudget recorta por cantidad y tamaño preservando los más recientes', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `Msg ${i} ` + 'x'.repeat(300),
  }));
  const trimmed = trimContextBudget(rows, 4, 1200);
  assert.equal(trimmed.totalMessages, 10);
  assert.ok(trimmed.includedMessages <= 4);
  assert.equal(trimmed.truncated, true);
  assert.match(trimmed.messages.at(-1).content, /^Msg 9 /);
});

test('parseSSEData y parseNDJSONLines decodifican flujos fragmentados', async () => {
  const sseBody = new ReadableStream({
    start(ctrl) {
      const enc = new TextEncoder();
      ctrl.enqueue(enc.encode('data: {"a":1}\n\nda'));
      ctrl.enqueue(enc.encode('ta: {"a":2}\n\ndata: [DONE]\n\n'));
      ctrl.close();
    },
  });
  const sseEvents = [];
  for await (const item of parseSSEData(new Response(sseBody), AbortSignal.timeout(2000))) {
    sseEvents.push(item);
  }
  assert.deepEqual(sseEvents, ['{"a":1}', '{"a":2}', '[DONE]']);

  const ndBody = new ReadableStream({
    start(ctrl) {
      const enc = new TextEncoder();
      ctrl.enqueue(enc.encode('{"m":"ho'));
      ctrl.enqueue(enc.encode('la"}\n{"done":true}\n'));
      ctrl.close();
    },
  });
  const ndEvents = [];
  for await (const item of parseNDJSONLines(new Response(ndBody), AbortSignal.timeout(2000))) {
    ndEvents.push(item);
  }
  assert.deepEqual(ndEvents, [{ m: 'hola' }, { done: true }]);
});

test('sanitización de adjuntos y filtro NSFW', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('...secret.txt'), 'secret.txt');
  assert.equal(isAllowedTextFile('notes.md', 'application/octet-stream'), true);
  assert.equal(isAllowedTextFile('malware.exe', 'application/x-msdownload'), false);
  assert.equal(detectNSFWContent('Un observatorio nevado al amanecer').blocked, false);
  assert.equal(detectNSFWContent('nsfw explicit content').blocked, true);
});


test('la autoridad permitida no depende de Origin ni de forwarded headers', () => {
  const previous = process.env.LUMORA_TRUSTED_ORIGIN;
  try {
    delete process.env.LUMORA_TRUSTED_ORIGIN;
    for (const host of ['127.0.0.1:43175', 'localhost:43175', '[::1]:43175']) {
      assert.equal(enforceRequestOrigin(new Headers({host, origin: 'http://' + host})), 'http://' + host);
    }
    for (const host of ['qa.invalid:43175', '127.0.0.1.qa.invalid', '127.1', 'localhost:65536', 'localhost@qa.invalid', 'localhost,qa.invalid']) {
      assert.throws(() => trustedRequestOrigin(new Headers({host, origin:'http://' + host})), error => error.status === 403);
    }
    assert.throws(() => enforceRequestOrigin(new Headers({host:'localhost:43175', origin:'https://localhost:43175', 'x-forwarded-proto':'https'})), error => error.status === 403);
    process.env.LUMORA_TRUSTED_ORIGIN = 'https://private.example.test:8443';
    const host = 'private.example.test:8443';
    assert.equal(enforceRequestOrigin(new Headers({host, origin:'https://' + host})), 'https://' + host);
    for (const badHost of ['private.example.test', 'qa.invalid:8443', 'localhost:43175']) {
      assert.throws(() => trustedRequestOrigin(new Headers({host:badHost,'x-forwarded-host':host})), error => error.status === 403);
    }
    assert.throws(() => enforceRequestOrigin(new Headers({host,origin:'http://' + host})), error => error.status === 403);
    for (const value of ['http://private.example.test', 'https://private.example.test/path', 'https://*.example.test', 'https://user:pass@private.example.test']) {
      process.env.LUMORA_TRUSTED_ORIGIN = value;
      assert.throws(() => trustedRequestOrigin(new Headers({host})), error => error.status === 503);
    }
  } finally {
    if (previous === undefined) delete process.env.LUMORA_TRUSTED_ORIGIN;
    else process.env.LUMORA_TRUSTED_ORIGIN = previous;
  }
});

for (const [format, parse, body] of [
  ['SSE', parseSSEData, 'data: 1\n\ndata: 2\n\n'],
  ['NDJSON', parseNDJSONLines, '1\n2\n'],
]) {
  test('GP-QA-001 · cancelar descarta el resto del bloque ' + format, async () => {
    const controller = new AbortController();
    const stream = parse(new Response(body), controller.signal);
    await stream.next();
    controller.abort();
    await assert.rejects(stream.next(), { name: 'AbortError' });
  });
}

test('GP-QA-001 · SSE une los campos data del mismo evento', async () => {
  const response = new Response('data: {"choices":\r\n: comment\r\ndata: []}\r\n\r\ndata: [DONE]\n\n');
  const events = await Array.fromAsync(parseSSEData(response, AbortSignal.timeout(2000)));
  assert.deepEqual(events, ['{"choices":\n[]}', '[DONE]']);
});
