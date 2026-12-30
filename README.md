# Apertelis — AI Creative Studio

**Apertelis** is a self-hosted, local-first AI creative studio built with **Next.js 16**, **React 19**, **TypeScript**, and **SQLite** (`node:sqlite`). It brings together streaming chat, structured prompt engineering, persistent image-generation queues (ComfyUI), a private media & prompt library, and transparent provider diagnostics in one cohesive dark/light interface.

> **Version:** `1.0.0-rc.2` ([public corrective prerelease](https://github.com/JYrz4/Apertelis-AI-Creative-Studio/releases/tag/v1.0.0-rc.2); source only) · **Manual en español:** [`docs/MANUAL-ES.md`](docs/MANUAL-ES.md)

![Apertelis Studio Dashboard](docs/capturas/inicio.webp)

The scenic castle-and-valley hero is an original AI-generated illustration commissioned and approved for this project. The demo screenshots show simulated offline content.

**Project history.** Apertelis began as Lumora, a privately developed student project. Development included assistance from ChatGPT. Written with Grok. Legacy technical identifiers (including the package name, LUMORA_ variables and .lumora storage) remain for compatibility.

---

## Key Capabilities

- **Professional Streaming Chat**
  - Server-Sent Events (SSE) streaming across offline simulation, Groq, Gemini (OpenAI-compat), OpenRouter, LM Studio/OpenAI-compatible, and native Ollama (NDJSON).
  - Real mid-stream cancellation (`AbortController`) with upstream abort and automatic refund of held live credits.
  - Persistent conversations with full-text search (escaped SQL `LIKE`), pinning, archiving, folders, inline renaming, pagination, JSON/Markdown export, and validated JSON import.
  - Message actions: copy, in-place user edit, edit-and-regenerate, and assistant turn regeneration.
  - Per-conversation model selector, temperature, max tokens, context message window, optional system instructions, and live estimated token meter.
  - Safe GFM Markdown rendering (`remark-gfm`), syntax-highlighted code blocks with copy button, and strict URL sanitization blocking `javascript:` / `data:` schemes.
  - Owner-isolated file attachments: text/code (≤ 256 KB UTF-8) and images (≤ 4 MB, EXIF/XMP stripped via `sharp`).
- **Consolidated Image Studio (`Imagine`)**
  - Operations: **Text → Image**, **Image → Image** (`denoise`), and **Upscale**.
  - Workflows: `BasePlate.json` (2-pass + upscale), `FastPlate.json` (1-pass), `Img2Img.json`, and `Upscale.json`.
  - Advanced parameters: negative prompt, steps, CFG, sampler, scheduler, and the primary sampler seed. For live queue jobs, the recorded seed survives recovery after the external job ID has been saved. Older recovered automatic jobs may have an unknown seed. The two-pass BasePlate workflow still chooses a separate random seed for its second sampler.
  - Persistent SQLite queue (`/api/image-jobs`) supporting **both** offline simulation and live ComfyUI with `external_id` restart recovery (resumes polling without duplicating `/prompt`), progress reporting, owner-scoped local cancellation (and pending ComfyUI job deletion by ID; no global interrupt), and atomic credit refunds. An interrupted live dispatch without a durable provider ID fails locally and returns held credits rather than automatically resubmitting; check the upstream queue before retrying.
- **Library & Prompt Studio (`Biblioteca`)**
  - **Images**: search (prompt, negative prompt, tags, seed), style & favorite filters, inline tags, metadata JSON export, FK-safe deletion, and one-click reuse in `Imagine`, `Img2Img`, or `Upscale`.
  - **Templates**: reusable prompt templates for Chat, Imagine, or System instructions with favorites and one-click launch.
- **Provider Architecture & Diagnostics (`Proveedores`)**
  - Unified `ChatProvider` and `ImageProvider` contracts with real capability flags and live model/checkpoint discovery (`/models`, `/api/tags`, ComfyUI `/object_info`).
  - Safe server environment checklist showing **presence only** — API keys are never returned to the browser.
- **Security & Persistence**
  - Revocable HttpOnly `SameSite=Lax` sessions, separate guest identities, single-session logout and `POST /api/auth/logout-all`.
  - Owner isolation across conversations, messages, attachments, images, jobs, and templates. This is a local operator-controlled service, not a multi-tenant deployment or encryption at rest.
  - CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy` headers.
  - Literal loopback validation (`127.0.0.1` / `[::1]`) and `redirect: "error"` on local AI servers (SSRF mitigation).
  - Checksum-verified SQLite migrations (`001` → `002` → `003` → `004` → `005`), online atomic backups (`VACUUM INTO`), and transactional credit handling. New POSIX stores and backups use restricted permissions and reject linked storage files; Windows folder ACLs remain the operator’s responsibility. Live synchronous credit reservations recover on the next authenticated balance/debit access after an owner process exits. An active owner renews its lease every 15 seconds (120-second expiry as a fallback for PID reuse or suspension); an expired request cannot save a free result. This assumes a same-host local SQLite store. Migration 005 cannot infer or refund credits lost by a pre-005 process; stop all older instances before upgrading.
  - Bounded multipart uploads and trusted request authority: the default local HTTP interface rejects untrusted host/origin combinations. Queued image jobs stay bound to the provider mode at submission.
  - Owner-authorized PNG previews/downloads omit text/EXIF/XMP, ICC and unrecognized ancillary metadata without recompressing pixels; the owner may explicitly retrieve the original with its metadata. This does not anonymize the visible image content. Newly generated outputs must decode as a valid, bounded still PNG before persistence and final charging; invalid results fail and return the reserved local credits.
  - See [local security boundaries](docs/LOCAL-SECURITY-BOUNDARIES.md) and [local privacy, backups and exports (ES)](docs/PRIVACIDAD-LOCAL.md).

| Chat | Imagine | Biblioteca | Proveedores | Mobile |
|---|---|---|---|---|
| ![Chat](docs/capturas/chat.webp) | ![Imagine](docs/capturas/imagine.webp) | ![Biblioteca](docs/capturas/biblioteca.webp) | ![Proveedores](docs/capturas/proveedores.webp) | ![Mobile](docs/capturas/movil.webp) |

---

## Offline Demo Quickstart (No GPU, No API Keys)

Requires **Node.js `24.24.0` LTS** and **npm `11.21.3`** (the version bundled with this Node release), or a compatible later patched 24.x/11.x release. Next.js and its ESLint configuration are pinned to `16.5.3` in this candidate after the [December 2026 security update](https://nextjs.org/blog/december-2026-security-release). The source ZIP needs these installed and may need Internet for the first dependency installation from npm; it is not a standalone executable. After installing, the offline demo needs no GPU, model downloads, API keys or paid services. Extract the source ZIP into a new writable directory and enter the directory containing `package.json`. Do not copy a live profile or credentials into this review.

### Windows (PowerShell)

Check the required versions first:

```powershell
node --version
npm.cmd --version
```

Use a new private SQLite store. The following variables apply to this PowerShell session only. Stop if any command fails, rather than starting with an incomplete installation.

```powershell
$env:LUMORA_AI_MODE = "mock"
$env:LUMORA_CHAT_MODE = "mock"
$env:LUMORA_IMAGE_MODE = "mock"
$env:LUMORA_STORE = "revision-p0"
$env:NEXT_TELEMETRY_DISABLED = "1"
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run db:migrate
npm.cmd run build
npm.cmd start
```

Open **http://127.0.0.1:3000**; the server binds to loopback. If that port is in use, use another free port with `npm.cmd start -- --port 3100`. Stop with Ctrl+C. The private review data lives in `.lumora/revision-p0.sqlite`. Do not reuse the store name if that directory already contains a different review or real account. Run `npm.cmd run dev` instead of the production build/start pair only for development.

### Linux / macOS

```sh
node --version
npm --version
export LUMORA_AI_MODE=mock LUMORA_CHAT_MODE=mock LUMORA_IMAGE_MODE=mock
export LUMORA_STORE=revision-p0 NEXT_TELEMETRY_DISABLED=1
npm ci --ignore-scripts --no-audit --no-fund
npm run db:migrate
npm run build
npm start
```

Open the same loopback URL.

### Updating an earlier store (migration 005)

1. Stop all writers on the old installation. With its correct `LUMORA_STORE` and working directory, create a verified SQLite backup: `npm.cmd run db:backup -- lumora-pre-005-unique.sqlite` (Windows) or `npm run db:backup -- lumora-pre-005-unique.sqlite` (Linux/macOS). Choose an unused ASCII filename. Keep the backup intact under `.lumora/backups/` and record its SHA-256. Do not copy a running database while ignoring WAL/SHM.
2. In a separate fresh extracted review folder, copy the verified backup to a **new, unused** `.lumora/revision-migrada.sqlite` path. Preserve the original and do not overwrite any existing store.
3. Set `LUMORA_STORE=revision-migrada` in the same terminal (PowerShell: `$env:LUMORA_STORE = "revision-migrada"`), keep the modes in mock as above, and run `npm.cmd run db:migrate` (Windows) or `npm run db:migrate` (Linux/macOS) before starting. Migrations 001-005 are applied and verified by checksum. Review the copied records; if anything fails, stop and retain the original backup. Do not manually roll back the schema.

This procedure does not modify or migrate an existing owner database unless you explicitly choose the copied-store migration above. The published rc.2 release notes report a fresh offline installation, production build, browser E2E and focused recovery tests on Windows. The required toolchain is Node 24.24.0 and npm 11.21.3. Those automated checks do not establish real GPU inference, external-engine compatibility or manual Windows UI acceptance. This is not an installer or a guarantee for other Windows configurations.

> **Honest Simulation Boundaries:** In the default `LUMORA_AI_MODE=mock` mode, chat responses and PNG outputs are synthetic placeholders explicitly badged as **Simulación offline**. They exercise the full SQLite persistence, streaming, queue, and security stack without pretending to be real model inference.

---

## Architecture

```mermaid
flowchart LR
  UI["Next.js 16 · React 19 · Zustand"] --> API["Route Handlers · Origin & Session Auth"]
  API --> SVC["Services (Chat SSE · Image Queue · Images)"]
  SVC --> REPO["Repositories (Conversations · Attachments · Prompts · Images)"]
  REPO --> DB["SQLite (node:sqlite WAL · Migrations 001–005)"]
  SVC --> AI["AI Provider Registry"]
  AI --> LLM["Mock · Groq · Gemini · OpenRouter · Ollama · OpenAI-compat"]
  AI --> IMG["Mock (sharp) · ComfyUI (BasePlate · FastPlate · Img2Img · Upscale)"]
```

---

## Configuring Real Providers

Copy `.env.example` to `.env.local` and set only server-side variables. See [`docs/PROVIDERS.md`](docs/PROVIDERS.md) for full details, endpoints, and resource guards.

**Bring your own authorized keys (self-hosted operator only).** The operator supplies API keys in the server environment for their own local instance; there is no per-user API-key vault or separate provider billing in this candidate. Do not expose a live instance to the public Internet using your personal provider keys. Mock credits are local simulation/account state, not a payment system or a guarantee of upstream cost. The optional seeded demo accounts use documented test credentials in a separate mock-only store; never reuse that store or expose it in a live deployment.

| Provider | Minimal `.env.local` configuration |
|---|---|
| Offline Demo (default) | `LUMORA_AI_MODE=mock` |
| Groq | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL` |
| Gemini | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| OpenRouter | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
| Ollama (local) | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=ollama`, `LOCAL_CHAT_MODEL` |
| LM Studio / OpenAI local | `LUMORA_CHAT_MODE=live`, `LUMORA_CHAT_PROVIDER=openai-compatible`, `LOCAL_CHAT_MODEL` |
| ComfyUI (local) | `LUMORA_IMAGE_MODE=live`, `COMFYUI_URL=http://127.0.0.1:8188` |

> Provider request/response contracts are verified with synthetic loopback test servers; this is not a real cloud inference or GPU model benchmark. Running real providers requires operator-provided authorized credentials and model licenses.

---

## Connect local ComfyUI on Windows (optional)

Apertelis is the client and library; ComfyUI is a separate image engine. Start with the [offline demo](#offline-demo-quickstart-no-gpu-no-api-keys) if you do not have a supported GPU or do not want to install models. The local image workflow requires your own ComfyUI installation and appropriately licensed model files, not a Comfy Cloud subscription or a cloud chat API key. Real GPU inference and installation of the external engine have not been independently qualified by this repository's mock/loopback tests.

### 1. Install and start the engine

Choose **one** local installation on the same Windows computer as the Apertelis server:

- **Comfy Desktop (recommended for newcomers):** Download the Windows installer from [Comfy's official download page](https://comfy.org/download), launch it, and follow the [Windows installation instructions](https://docs.comfy.org/installation/desktop/install). On first launch, review the detected hardware, version and installation location and choose a local build on this PC, not Comfy Cloud. Read the terms and start the installation; optional telemetry and beta features are not required here. Open the installed local build from **Builds** and wait for its running status. The build's **Startup arguments** and log/terminal pages show the actual listening port; use that port. See [the build management guide](https://docs.comfy.org/installation/desktop/usage/instance-management).
- **ComfyUI Portable:** If you prefer a standalone folder, follow the [official Windows Portable guide](https://docs.comfy.org/installation/comfyui_portable_windows). Select the package appropriate for your GPU, download it from that guide's official release links, extract the archive to a writable folder and run its corresponding launcher (for example, run_nvidia_gpu.bat for the NVIDIA package). The standard portable launch normally reports http://127.0.0.1:8188 in its console. Keep that console open. Do not select an arbitrary GPU package or add custom Python dependencies merely to connect Apertelis.

Use the actual local listening URL printed by your build; Desktop versions and port settings can differ from Portable. The COMFYUI_URL setting accepts a literal loopback address (127.0.0.1 or [::1]) with a port and root path, **not** a LAN address, hostname such as localhost, cloud URL, credentials in the URL or arbitrary proxy path. The default local Apertelis browser server does not require setting LUMORA_TRUSTED_ORIGIN; leave it unset for this guide. If ComfyUI displays localhost, use the corresponding literal loopback address with the same port. Keep the engine bound locally; do not enable LAN/public access, port forwarding or any shared operator server. Review [ComfyUI's system requirements](https://docs.comfy.org/installation/system_requirements); image generation needs memory and disk space appropriate for the model. CPU execution, if supported by your installed build, is much slower.

### 2. Install only the models needed for your selected workflow

With Portable, place the files in the chosen installation's ComfyUI/models/checkpoints, ComfyUI/models/loras and ComfyUI/models/upscale_models respectively. In Desktop, open the active build's model folders or Storage tab to use its configured shared folder (do not assume its installation path). If using existing model folders rather than copies, see [official model-path configuration](https://docs.comfy.org/installation/comfyui_portable_windows#adding-extra-model-paths), back up your config before editing, and restart the local engine when required so its loaders recognize the files.

For a first smoke test, choose **General + FastPlate**. This only needs one compatible SDXL checkpoint, with no LoRA or upscaler. For example, the default filename already configured is Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors, available on the [publisher's model page and terms](https://huggingface.co/RunDiffusion/Juggernaut-XL-v9). Alternatively, the [Stability AI SDXL base model card](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0) lists the single checkpoint sd_xl_base_1.0.safetensors; set COMFYUI_CHECKPOINT_DEFAULT to its exact filename if you choose that authorized alternative. Review the specific model's license, restrictions and file integrity before downloading or using any weights. Neither is included. This is a compatibility example, not a claim that the exact weights have been tested here or that you can use them for paid services.

| Built-in workflow (included file) | What your local installation needs |
|---|---|
| [FastPlate.json](workflows/FastPlate.json) — single-pass text-to-image | Compatible SDXL checkpoint (Anime selects the anime checkpoint instead). No LoRA or upscaler is used in this graph. |
| [BasePlate.json](workflows/BasePlate.json) — two sampling passes + model upscale | Checkpoint + compatible upscale model. General disables the LoRA; Default, Realistic and Anime use different fixed LoRA filenames below. The second sampler requires the sampler/scheduler supported by your engine; use FastPlate if it is unavailable or your hardware cannot run it. |
| [Img2Img.json](workflows/Img2Img.json) — image-to-image | Checkpoint and an image already in your own Apertelis library. The engine receives the source image over the local API and applies the denoise setting. |
| [Upscale.json](workflows/Upscale.json) — model upscaling | Compatible upscaler and an image from your own library; no checkpoint or LoRA in this graph. |

Exact configured filenames (case and extensions matter; use the values actually reported by your local ComfyUI loaders):

- Default and general/realistic checkpoint (override COMFYUI_CHECKPOINT_DEFAULT): Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors.
- Anime checkpoint (override COMFYUI_CHECKPOINT_ANIME): ponyDiffusionV6XL_v6StartWithThisOne-003.safetensors.
- Upscaler (override COMFYUI_UPSCALER): 4xUltrasharp_4xUltrasharpV10.pt.
- BasePlate LoRAs: Default LoRA-NaturePhotoreal-landscapes-SDXL-v1.safetensors; Realistic LoRA-NaturePhotoreal-landscapes-SDXL.safetensors; Anime add-detail-xl.safetensors. Their filenames are fixed by the preset in this version. General removes the LoRA node; FastPlate has no LoRA node. Do not rename an unrelated weight to pretend it is the requested model. Use a preset you have a compatible and authorized file for.
- The upstream engine, checkpoints, LoRAs and upscalers are separate; no rights are granted for them here. The documented historical UltraSharp weight has non-commercial conditions; use a compatible authorized alternative via COMFYUI_UPSCALER if your use requires it. See [third-party notices](AVISOS-DE-TERCEROS.md).

### 3. Verify the local HTTP API before enabling live images

Open a new PowerShell window; use the real port from step 1 (8188 is the portable example). These are read-only checks to **your own** loopback engine:

```powershell
$comfy = 'http://127.0.0.1:8188'
$stats = Invoke-RestMethod -Uri "$comfy/system_stats" -TimeoutSec 5
$stats.system.comfyui_version
$models = Invoke-RestMethod -Uri "$comfy/object_info/CheckpointLoaderSimple" -TimeoutSec 5
$models.CheckpointLoaderSimple.input.required.ckpt_name[0]
```

The first response should contain a system object; the second lists recognized checkpoint names on supported versions. Optional inspection of the same root's /object_info/LoraLoader and /object_info/UpscaleModelLoader can confirm their model lists. If the checkpoint list is empty or the port does not respond, fix ComfyUI first. See [official server routes](https://docs.comfy.org/development/comfyui-server/comms_routes). A reachable API is not proof that the selected model can complete a GPU job.

### 4. Configure Apertelis from its extracted source folder

Follow the [Windows PowerShell requirements](#windows-powershell) above first. Set the following in a fresh PowerShell session, changing the ComfyUI port and checkpoint to match step 3. Pick a **new unused** store name for this live-mode check. Keep chat mocked; no chat provider keys are needed. Do not copy real accounts, old mock queues or a maintainer's credentials into it.

```powershell
$env:LUMORA_AI_MODE = "mock"
$env:LUMORA_CHAT_MODE = "mock"
$env:LUMORA_IMAGE_MODE = "live"
$env:LUMORA_STORE = "comfy-local-review"
$env:COMFYUI_URL = "http://127.0.0.1:8188"
$env:COMFYUI_CHECKPOINT_DEFAULT = "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"
$env:NEXT_TELEMETRY_DISABLED = "1"
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run db:migrate
npm.cmd run build
npm.cmd start
```

Install dependencies/build only as needed; stop if commands fail. These settings are local to the PowerShell process. Alternatively create an ignored .env.local containing your own server settings, but set LUMORA_STORE explicitly in the terminal for migration and launch. Do not commit .env.local, models, the store or credentials. If the server port is occupied by a different service, use npm.cmd start -- --port 3100 and open that exact loopback origin. Keep the console running.

### 5. Generate one image and verify the result

1. Open Apertelis at its printed local URL. Open **Proveedores**, run **Ejecutar diagnóstico**, confirm that image mode is ComfyUI (local) rather than Simulación offline and that the engine is ready. Inspect the checkpoint list when available. Diagnostics establish connectivity, not model rights or successful inference.
2. Open **Imagine**, choose **Texto → Imagen**, style **General**, then **FastPlate (1 paso)** under **Perfil de workflow**. Choose a supported aspect ratio (1:1 is 1024×1024), use one short benign prompt such as "a quiet mountain lake at sunrise", and leave sampler settings at the workflow defaults for the first check. One successful completion with a real preview and entry in **Biblioteca** confirms the live local path on your machine.
3. For **Img → Img** or **Escalar**, select an image from your own library as **Imagen de origen**; use only images you have permission to process. Img2Img uses the denoise slider. Upscaling also requires the configured upscaler. Do not expect both operations to work before the relevant model is installed.
4. To return to simulation, stop this Apertelis server from its console, set LUMORA_IMAGE_MODE=mock in a separate fresh or correctly configured shell and choose a separate mock store. Restart. Do not reuse a queue across mock/live modes just to test. Closing the engine while a job is active may leave upstream work pending; inspect only your own ComfyUI queue and avoid stopping unrelated jobs.

### Workflow files: API format versus canvas format

The four links above are actual bundled, versioned JSON **ComfyUI API** graphs, not screenshots or model downloads. Apertelis imports them from workflows/ and fills the approved node inputs with your prompt, model names, dimensions, seed and source image. It sends the resulting graph to the local /prompt endpoint, polls the queue/history, and retrieves the resulting image. No manual importing is necessary for Apertelis. [Official API workflow format documentation](https://docs.comfy.org/development/api-development/workflow-api-format) distinguishes the API JSON from the visual save format: recent frontends can load API-format JSON without its original layout, but this repository does not ship a separate arranged UI graph or certify a GUI import across engine versions. If inspecting a graph in your ComfyUI frontend, choose its API-format loading option where supported; model/source inputs may still need filling. The frontend's File → Export Workflow (API) is the way to create an API-format graph. Do not replace these files with arbitrary canvas JSON: the integration expects specific node IDs and classes. No custom nodes are required by the bundled core-node graphs; your engine still needs the required nodes/models.

### Troubleshooting and privacy

| Issue | What to check |
|---|---|
| Connection unavailable / timeout | Confirm the engine is running at the actual literal loopback address/port. Repeat /system_stats, check the local console/logs; stop neither an unrelated process nor your firewall. No public listen address is needed. |
| Invalid checkpoint, missing LoRA or model loader | Check the exact filename and model folder for that specific build; refresh/restart ComfyUI. Choose General + FastPlate to avoid optional LoRAs/upscale and custom sampler requirements. |
| Output runs out of GPU memory or is too slow | Start with FastPlate, one image at a time, unload other GPU models at their own app controls; try a supported smaller resolution/model configuration or continue with mock. Do not activate concurrent local LLM + real ComfyUI by overriding the resource guard unless your machine can handle it. |
| Preview says simulated | Image mode must be live in the server process, with chat independently mocked and your own live-review store. Changing the browser alone cannot switch the engine. Jobs are bound to their mode at submission; incompatible work fails safely and returns held local credits. |
| Cancellation requested or interrupted engine | The studio removes an owned pending ComfyUI job by ID when possible; it does not call the engine-wide interrupt. A running job may finish upstream even after local cancellation; its late result is not persisted and held local credits are returned once. Check your own upstream job; preserve the store and do not blindly re-submit. The app persists external job IDs for recovery. |

**Bring your own engine and model files.** Local ComfyUI workflows do not require a key from the maintainer. Optional cloud chat providers use only credentials that you supply to your own server, never a shared bundle of keys or browser-visible key values. Cloud chat may transmit prompts/attachments to the chosen provider according to its capabilities and settings; do not send private content unless intended and authorized. Keep Apertelis and ComfyUI on your own machine and never expose either as an unauthenticated public service. Follow [local privacy guidance](docs/PRIVACIDAD-LOCAL.md): the private store and original images may contain sensitive metadata, and cloud chat can transmit attachments to upstream providers.

---

## Verification, Migrations & Benchmarks

```sh
npm run lint                  # ESLint (0 errors, 0 warnings)
npm run typecheck             # TypeScript strict check
npm run db:verify-migrations  # Fresh, 001->002->003->004->005 upgrade, backup & checksum guard
npm run db:backup             # Online atomic backup via VACUUM INTO
npm run audit:licenses        # Dependency license inventory & strong-copyleft check
npm run build                 # Production Next.js build
npm test                      # Unit + HTTP integration suites
npm run test:e2e              # Headless browser E2E (desktop & mobile, dark & light)
npm run bench                 # Representative studio latency benchmarks
```

See [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md) for measured results. For a reproducible offline workflow with scoped HTTP evidence, see the [Spanish portfolio case study](docs/portfolio/CASE-STUDY-ES.md).

---

## Licensing & Third-Party Notices

- **Apertelis source code and associated documentation:** [MIT License](LICENSE), copyright (c) 2026 JYrz4. Third-party components, fonts, assets and external models remain subject to their own terms; project-origin assets are covered only to the extent rights are held.
- **npm dependency audit:** [`docs/LICENSE-AUDIT.md`](docs/LICENSE-AUDIT.md) (generated by `npm run audit:licenses -- --write`).
- **Third-party UI source and assets:** Shadcn/ui's adapted components retain their [MIT notice](docs/licenses/shadcn-ui-MIT.txt); the two bundled Geist fonts retain their OFL.
- **Fonts, external engines & model weights:** [`AVISOS-DE-TERCEROS.md`](AVISOS-DE-TERCEROS.md). No model weights or GPL ComfyUI binaries are bundled.
- **Release history:** [`CHANGELOG.md`](CHANGELOG.md).
- **Design tokens & visual system:** [`SISTEMA-DE-DISENO.md`](SISTEMA-DE-DISENO.md).

## Citation

Suggested citation (not an additional license condition):

> JYrz4 (2026). *Apertelis — AI Creative Studio* (v1.0.0-rc.2) [Software]. https://github.com/JYrz4/Apertelis-AI-Creative-Studio/releases/tag/v1.0.0-rc.2
