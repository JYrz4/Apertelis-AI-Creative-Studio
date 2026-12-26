import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

export function localApp() {
  const name = 'test-' + randomBytes(6).toString('hex');
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', LUMORA_AI_MODE: 'mock',
    LUMORA_CHAT_MODE: 'mock', LUMORA_IMAGE_MODE: 'mock', LUMORA_STORE: name, LUMORA_TRUSTED_ORIGIN: '',
    LUMORA_CHAT_PROVIDER: 'openrouter', LOCAL_CHAT_API_KEY: '', GROQ_API_KEY: '', GROQ_MODEL: '', GEMINI_API_KEY: '', GEMINI_MODEL: '', OPENROUTER_API_KEY: '', OPENROUTER_MODEL: '', COMFYUI_URL: 'http://127.0.0.1:8188' };
  let child;
  let origin;
  return {
    storagePath: ".lumora/" + name + ".sqlite",
    get origin() { return origin; },
    migrate() {
      execFileSync(process.execPath, ['scripts/migrate.mjs'], { env });
    },
    async start(overrides = {}, preload) {
      const probe = createServer().listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const { port } = probe.address();
      await new Promise(resolve => probe.close(resolve));
      origin = 'http://127.0.0.1:' + port;
      let output = '';
      child = spawn(process.execPath, [
        ...(preload ? ['--import', preload] : []),
        'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port),
      ], { env: { ...env, ...overrides, LUMORA_STORE: name }, stdio: ['ignore', 'pipe', 'pipe'] });
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', chunk => { output = (output + chunk).slice(-6000); });
      }
      for (let i = 0; i < 80; i++) {
        if (child.exitCode !== null) break;
        try {
          const host = overrides.LUMORA_TRUSTED_ORIGIN ? new URL(overrides.LUMORA_TRUSTED_ORIGIN).host : undefined;
          // Fetch can replace custom Host; only the configured private-proxy
          // fixture needs raw HTTP here. The connection is still loopback.
          if (host) {
            const ok = await new Promise((resolve, reject) => {
              const probe = httpRequest(origin + '/api', { headers: { host }, signal: AbortSignal.timeout(1000) }, res => { res.resume(); resolve(res.statusCode === 200); });
              probe.on('error', reject); probe.end();
            });
            if (ok) return;
          } else if ((await fetch(origin + '/api', { signal: AbortSignal.timeout(1000) })).ok) return;
        } catch (error) {
          if (error.cause?.code === 'EACCES') throw new Error('El cliente de pruebas necesita acceso a 127.0.0.1');
        }
        await delay(100);
      }
      throw new Error('El servidor no responde: ' + output);
    },
    // SIGTERM drains Next after() work on POSIX. Pass SIGKILL only for a crash fixture.
    async stop(signal = 'SIGTERM') {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill(signal);
        await exited;
      }
    },
    async dispose() {
      await this.stop();
      for (const suffix of ['', '-wal', '-shm']) rmSync('.lumora/' + name + '.sqlite' + suffix, { force: true });
    },
    client() {
      const cookies = new Map();
      return {
        cookies,
        async request(path, { method = 'GET', json, headers = {} } = {}) {
          const response = await fetch(origin + path, {
            method, signal: AbortSignal.timeout(10_000),
            headers: {
              ...(cookies.size ? { cookie: Array.from(cookies.values()).join('; ') } : {}),
              ...(method === 'GET' ? {} : { origin }),
              ...(json === undefined ? {} : { 'content-type': 'application/json' }),
              ...headers,
            },
            body: json === undefined ? undefined : JSON.stringify(json),
          });
          for (const cookie of response.headers.getSetCookie()) {
            const pair = cookie.split(';')[0];
            const name = pair.split('=')[0];
            if (pair.endsWith('=')) cookies.delete(name);
            else cookies.set(name, pair);
          }
          return response;
        },
      };
    },
  };
}
