# Provider Architecture & Matrix

> **Credential boundary:** This is a local/self-hosted studio. Provider keys are configured by the operator in server-side environment variables (not in the browser or a per-user key vault). An externally exposed live server would share its configured upstream access, so do not make a public deployment using personal keys. The offline mock mode requires no keys, weights or paid services. Provider/model names describe compatibility only; no affiliation or model-license grant is implied.


Apertelis separates **offline simulation** (`mock`) from **live inference** (`live`) strictly via server-side environment variables. Provider API keys are kept on the server. With a live cloud provider, the selected conversation/context, instructions and attachment text (and image pixels for vision-capable providers) may be sent upstream under the provider’s terms. See [local privacy (ES)](PRIVACIDAD-LOCAL.md).

## Chat Providers

| ID | Engine | Endpoint / Transport | Streaming | Discovery | Vision | Required Server Vars |
|---|---|---|---|---|---|---|
| `mock` | Built-in offline simulator | In-process | Simulated chunked SSE | Static (`lumora-demo-sim`) | No | None (default) |
| `groq` | Groq Cloud | `https://api.groq.com/openai/v1/chat/completions` | SSE | `GET /models` | No | `GROQ_API_KEY`, `GROQ_MODEL` |
| `gemini` | Google Gemini (OpenAI-compat) | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | SSE | `GET /models` | Yes | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| `openrouter` | OpenRouter | `https://openrouter.ai/api/v1/chat/completions` | SSE | `GET /models` | Yes | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
| `ollama` | Local Ollama (native) | `http://127.0.0.1:11434/api/chat` | NDJSON | `GET /api/tags` | Yes | `LOCAL_CHAT_MODEL` (optional `LOCAL_CHAT_URL`) |
| `openai-compatible` | LM Studio / local OpenAI server | `http://127.0.0.1:1234/v1/chat/completions` | SSE | `GET /v1/models` | No | `LOCAL_CHAT_MODEL` (optional `LOCAL_CHAT_URL`, `LOCAL_CHAT_API_KEY`) |

### Safety & Resource Guards
- Local chat URLs **must** be literal loopback (`127.0.0.1` or `[::1]`) with exact expected path, no credentials, no query string, and no fragment (SSRF protection).
- Redirects are disabled (`redirect: "error"`) on every upstream fetch.
- Ollama requests send `keep_alive: 0` to release VRAM immediately after completion.
- By default, Apertelis prevents running a local LLM and live ComfyUI simultaneously to avoid GPU VRAM contention (`LUMORA_ALLOW_CONCURRENT_LOCAL_GPU=1` overrides this only if your hardware permits).
- Model overrides from the client are accepted **only** if they match the configured default model or `LUMORA_ALLOWED_MODELS`.
- Cloud & local error responses are normalized (`429 -> 503 provider_unavailable`, `404/401/403 -> 502 provider_response`, timeout -> `504 provider_timeout`) and sanitized to never leak upstream private details or keys.

## Image Providers

| ID | Engine | Operations | Workflows | Queue Recovery | Cancellation |
|---|---|---|---|---|---|
| `mock` | Built-in `sharp` simulator | `txt2img`, `img2img`, `upscale` | `baseplate`, `fast`, `img2img`, `upscale` | Lease-based SQLite recovery | Instant local cancel |
| `comfyui` | Local ComfyUI HTTP API | `txt2img`, `img2img`, `upscale` | `BasePlate.json`, `FastPlate.json`, `Img2Img.json`, `Upscale.json` | Persists `external_id` (`prompt_id`) so restarts resume polling without re-submitting | Owned pending job deletion by ID + local credit refund; no global interrupt, running GPU jobs may finish |

### Workflow Notes
- `BasePlate.json`: 2-pass SDXL sampling with optional LoRA + model upscaler.
- `FastPlate.json`: single-pass SDXL sampling for faster iterations.
- `Img2Img.json`: uploads source image via `POST /upload/image`, encodes through VAE, samples with configurable `denoise`.
- `Upscale.json`: uploads source image and runs `ImageUpscaleWithModel`.
- Optional overrides: `COMFYUI_CHECKPOINT_DEFAULT`, `COMFYUI_CHECKPOINT_ANIME`, `COMFYUI_UPSCALER`.
- **No weights are bundled.** Verify model licenses before installing checkpoints, LoRAs, or upscalers in ComfyUI. For installing/testing a local engine and API workflows, see the [README guide](../README.md#connect-local-comfyui-on-windows-optional). See [local security boundaries](LOCAL-SECURITY-BOUNDARIES.md) for mode-bound recovery/pending-only cancellation.
