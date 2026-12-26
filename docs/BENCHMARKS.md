# Benchmarks (Offline Simulation Build)

Measured against a freshly compiled production build (`next build --webpack` + `next start --hostname 127.0.0.1`) using a disposable SQLite WAL store in offline simulation mode (`LUMORA_AI_MODE=mock`). Run `npm run bench` to reproduce.

> These measurements evaluate **Lumora's Next.js + SQLite studio overhead**, not external LLM or GPU image-generation throughput.

## Environment

- **Version:** `1.0.0-rc.1`
- **Runtime:** Node.js `v24.16.0`, npm `11.13.0`
- **OS:** Windows (loopback `127.0.0.1`)
- **Database:** `node:sqlite` (`DatabaseSync`, `WAL`, `foreign_keys = ON`)

## Measured Results

| Metric / Endpoint | Samples (`n`) | p50 (ms) | p95 (ms) | Max (ms) | Mean Bytes |
|---|---:|---:|---:|---:|---:|
| Server startup | 1 | 863.00 | — | — | — |
| Cold SSR (`/`) | 1 | 32.16 | — | — | — |
| Warm SSR (`/`) | 30 | 2.43 | 4.93 | 4.99 | 18,663 |
| `/api/credits` | 30 | 1.76 | 3.63 | 7.51 | 95 |
| `/api/providers` | 20 | 1.63 | 2.31 | 109.77 | 2,475 |
| `/api/chat` (JSON) | 5 | 5.19 | 20.41 | 20.41 | 438 |
| `/api/conversations?summary=1` | 30 | 1.71 | 4.02 | 4.56 | 3,286 |
| `/api/conversations?q=Chat` | 20 | 1.82 | 2.10 | 2.35 | 3,286 |
| `/api/imagine` (simulated PNG) | 4 | 11.92 | 19.92 | 19.92 | 392 |
| `/api/gallery` | 20 | 2.30 | 4.02 | 5.42 | 2,345 |
| `/api/prompts` | 20 | 1.74 | 2.41 | 5.84 | 14 |
| `/api/images/[id]` (PNG blob) | 30 | 2.15 | 5.11 | 5.56 | 16,050 |

### SSE Streaming Chat (`/api/chat` with `stream: true`)

| Samples (`n`) | TTFT p50 (ms) | TTFT p95 (ms) | Total p50 (ms) | Total p95 (ms) |
|---:|---:|---:|---:|---:|
| 5 | 3.73 | 4.18 | 155.61 | 155.74 |

*Total SSE duration includes the deliberate 12 ms per-chunk pacing inside the built-in offline simulator.*
