import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const fixture = new URL(process.env.LUMORA_TEST_PROVIDER_ORIGIN);
assert.equal(fixture.hostname, '127.0.0.1');

const paths = new Map([
  ['https://openrouter.ai/api/v1/chat/completions', '/openrouter'],
  ['https://api.groq.com/openai/v1/chat/completions', '/groq'],
  ['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', '/gemini'],
]);

globalThis.fetch = function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  const path = paths.get(url.href);
  if (path) return originalFetch(new URL(path, fixture), options);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Outbound HTTP is forbidden in provider tests');
  return originalFetch(input, options);
};

// Exercise the real transport timeout without waiting 30 seconds in the suite.
const timeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = ms => timeout(ms === 30_000 ? 350 : ms);
