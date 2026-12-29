# Changelog

## 1.0.0-rc.2 - private corrective candidate (2026-12-29)

- Preserve the original APT-301 correction; reject interrupted provider streams before saving turns or charging credits, respect cancellation within buffered transport chunks, and combine SSE data fields.
- Record live synchronous reservations atomically with the debit, recover abandoned reservations on first authenticated balance/debit access, and consume the reservation in the same transaction as result persistence. Provider cancellation and interrupted streams remain refundable; completed turns are not refunded after restart. Separate existing ComfyUI queue claims are unchanged.


## 1.0.0-rc.1 · initial public snapshot preparation (2026-12-26)

- Apply MIT to the project’s own source and associated documentation and retain upstream notices. Add concise provenance, development assistance credits and citation guidance.
- Recover queued live dispatch safely when no durable upstream job ID exists; refund held local credits once, without resubmitting. Reject invalid or corrupted PNG outputs before storage or charging.
- This snapshot contains the corrected release candidate; older development milestones below were private, not public releases of Apertelis.

## 1.0.0-rc.1 · safety and runtime integration (private candidate)

- Trust local request authority, bound multipart uploads, bind persisted jobs to provider mode and replace global ComfyUI interruption with pending owned-job cancellation.
- Protect new local stores/backups, reject linked SQLite/storage paths and provide metadata-safe PNG shares while preserving owner-accessible originals.
- Update pinned Node, Next.js and development dependencies; preserve legacy technical identifiers and document local ComfyUI API workflows.

## 1.0.0-rc.1 · Apertelis brand preparation (private, 2026-12-25)

- Adopt Apertelis — AI Creative Studio as the public-facing project name and document the former Lumora development history.
- Update presentation text, metadata and synthetic screenshots while retaining storage, API, model and workflow identifiers for compatibility. No license grant, release or visibility change.

## 1.0.0-rc.1 · hero and publication preparation

- Replace only the castle horizon artwork with a maintainer-approved AI-generated valley illustration (lossless WebP; layout unchanged).
- Refresh synthetic home documentation screenshots and clarify local operator credentials, original MIT proposal and third-party notices.

Development milestones of Apertelis are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 1.0.0-rc.1 — 2026-12-25 (earlier private candidate)

### Added
- **Streaming Chat Studio**: Real Server-Sent Events (SSE) streaming across mock, Groq, Gemini, OpenRouter, LM Studio/OpenAI-compatible, and Ollama (NDJSON) adapters with live abort/cancellation and atomic credit handling.
- **Conversation Management**: Search across titles and messages (escaped SQL LIKE), pin/unpin, archive/restore, folders, inline renaming, JSON/Markdown export, and validated JSON import.
- **Message Actions & Context Control**: In-place user message editing, edit-and-regenerate, assistant turn regeneration, per-conversation model/temperature/maxTokens/contextMessages/systemPrompt settings, and context token estimate bar.
- **Safe Markdown & Code Rendering**: `remark-gfm`, syntax highlighting via `react-syntax-highlighter` with copy button, and strict `urlTransform` blocking unsafe URL schemes (`javascript:`, `data:`, protocol-relative).
- **Safe Attachments**: Owner-isolated text/code (≤ 256 KB UTF-8) and image (≤ 4 MB, EXIF-stripped via `sharp`) attachments linked to chat messages.
- **Extensible Provider Architecture & Diagnostics**: Unified `ChatProvider` / `ImageProvider` contracts, capability reporting, live model discovery (`/models`, `/api/tags`, ComfyUI `/object_info`), and a dedicated **Proveedores** view displaying server variable presence without ever exposing secrets.
- **Consolidated Imagine Queue & Workflows**: Added `FastPlate`, `Img2Img`, and `Upscale` API workflows alongside `BasePlate`. Persistent `/api/image-jobs` queue now supports live ComfyUI with `external_id` restart recovery, progress polling via `/queue`, `/upload/image`, cancellation via `/queue` delete + `/interrupt`, and atomic credit refunds.
- **Biblioteca & Prompt Studio**: Unified library with **Imágenes** (search, style/favorite filters, tags, metadata JSON export, FK-safe delete, reuse/img2img/upscale actions) and **Plantillas** (CRUD, favorites, quick launch into Chat or Imagine).
- **Security Hardening**: CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy` headers; `POST /api/auth/logout-all` session revocation.
- **Database Migration `003_studio_consolidation.sql`** plus `scripts/backup.mjs`, `scripts/verify-migrations.mjs`, and `scripts/license-audit.mjs`.
- **Tests, E2E, Benchmarks & CI**: Unit tests, streaming/attachment/live-queue/library integration suites, Playwright E2E test suite across desktop/mobile and dark/light themes, representative benchmarks, and `.github/workflows/ci.yml`.
- **Documentation**: Professional English `README.md`, Spanish manual (`docs/MANUAL-ES.md`), provider reference (`docs/PROVIDERS.md`), benchmarks (`docs/BENCHMARKS.md`), license audit (`docs/LICENSE-AUDIT.md`), and an initial license proposal (superseded by the effective MIT license in the current snapshot).

### Preserved
- Full backwards compatibility with migrations `001` and `002`, existing API contracts, visual identity (`SISTEMA-DE-DISENO.md`, Geist fonts, Aurora CSS ribbon, dark/light themes), and all 7 baseline test suites.

## 0.2.0 — 2026-12-01 (private demo-stability milestone)
- SQLite migration baseline (`001_initial.sql`, `002_image_jobs.sql`), revocable sessions, owner isolation, simulated image job queue, profile rename, atomic demo credits, and baseline provider adapters.
