import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { imageProvider } from "../ai";
import { ProviderError } from "../ai/contracts";
import type { Principal } from "../auth";
import { database, transaction } from "../db";
import { HttpError } from "../errors";
import { limit } from "../rate-limit";
import { saveImage } from "../repositories/images";
import { balance, chargeInTransaction, refundHeldInTransaction } from "../tokens";
import { buildImageMetadata, parseImageInput, renderImage, resolveSourceImageBuffer, type ImageParameters } from "./images";

type State = "pending" | "processing" | "completed" | "failed";
type Row = {
  id: string;
  input: string;
  state: State;
  created_ms: number;
  image_id: string | null;
  error: string | null;
  metadata: string | null;
  provider: string;
  external_id: string | null;
  progress: number;
  stage: string;
};

export function jobsFor(owner: number) {
  const rows = database().prepare(`
    SELECT j.id, j.input, j.state, j.created_ms, j.image_id, j.error, j.provider, j.external_id, j.progress, j.stage, i.metadata
    FROM image_jobs j LEFT JOIN images i ON i.id = j.image_id
    WHERE j.principal_id = ?
    ORDER BY (j.state IN ('pending','processing')) DESC, j.created_ms DESC, j.id DESC
    LIMIT 20
  `).all(owner) as Row[];
  return rows.map(row => ({
    id: row.id,
    parameters: JSON.parse(row.input) as ImageParameters,
    status: row.state,
    createdAt: row.created_ms,
    provider: row.provider ?? "mock",
    simulated: (row.provider ?? "mock") === "mock",
    externalId: row.external_id ?? null,
    progress: Number(row.progress ?? 0),
    stage: row.stage ?? "queued",
    imageUrl: row.image_id ? "/api/images/" + row.image_id : null,
    error: row.error,
    result: row.metadata ? JSON.parse(row.metadata).result as Awaited<ReturnType<typeof renderImage>>["metadata"]["result"] : null,
  }));
}

export function submitJob(principal: Principal, key: string | null, body: unknown) {
  if (!key || !/^[a-zA-Z0-9_-]{16,80}$/.test(key)) throw new HttpError(400, "Se requiere una clave de solicitud válida");
  const parsed = parseImageInput(body);
  // Validate source image ownership before enqueueing
  resolveSourceImageBuffer(principal.id, parsed);
  const input = JSON.stringify(parsed);

  return transaction(db => {
    const prior = db.prepare("SELECT id, input FROM image_jobs WHERE principal_id = ? AND request_key = ?").get(principal.id, key);
    if (prior) {
      if (prior.input !== input) throw new HttpError(409, "La clave ya corresponde a otra solicitud");
      return String(prior.id);
    }
    const active = db.prepare("SELECT id, input FROM image_jobs WHERE principal_id = ? AND state IN ('pending','processing')").get(principal.id);
    if (active) {
      throw new HttpError(409, "Ya hay una generación activa");
    }
    const provider = imageProvider();
    const available = balance(principal).tokensRemaining;
    if (available !== -1 && available < (principal.user_id === null ? 25 : 50)) {
      throw new HttpError(402, "No tienes suficientes créditos");
    }
    limit("image:" + principal.id, 4);
    limit("image-global", 12);
    const id = randomUUID();
    const now = Date.now();
    db.prepare(`
      INSERT INTO image_jobs (id, principal_id, request_key, input, state, created_ms, updated_ms, provider, progress, stage)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, 0, 'queued')
    `).run(id, principal.id, key, input, now, now, provider.id);
    return id;
  });
}

function failAndRefund(principal: Principal, jobId: string, claim: string, errorMessage: string, stage = "failed") {
  transaction(db => {
    const row = db.prepare(`
      SELECT credit_held, credit_period, credit_cost
      FROM image_jobs WHERE id = ? AND claim = ? AND state = 'processing'
    `).get(jobId, claim);
    if (!row) return;
    if (row.credit_held && row.credit_period !== null && Number(row.credit_cost) > 0) {
      refundHeldInTransaction(db, principal, { period: Number(row.credit_period), cost: Number(row.credit_cost) });
    }
    db.prepare(`
      UPDATE image_jobs
      SET state = 'failed', stage = ?, progress = 0, error = ?, claim = NULL, lease_until = NULL,
          credit_held = 0, updated_ms = ?
      WHERE id = ? AND claim = ? AND state = 'processing'
    `).run(stage, errorMessage, Date.now(), jobId, claim);
  });
}

function renewLease(jobId: string, claim: string, progress: number, stage: string, leaseMs = 20_000): boolean {
  const res = database().prepare(`
    UPDATE image_jobs
    SET lease_until = ?, progress = ?, stage = ?, updated_ms = ?
    WHERE id = ? AND claim = ? AND state = 'processing'
  `).run(Date.now() + leaseMs, progress, stage, Date.now(), jobId, claim);
  return res.changes > 0;
}

export async function processJob(principal: Principal) {
  const claim = randomUUID();
  const now = Date.now();
  const job = database().prepare(`
    UPDATE image_jobs
    SET state = 'processing', claim = ?, lease_until = ?, updated_ms = ?, stage = 'starting'
    WHERE principal_id = ? AND (state = 'pending' OR (state = 'processing' AND lease_until <= ?))
    RETURNING id, input, provider, external_id, resolved_seed, credit_held, credit_period, credit_cost
  `).get(claim, now + 20_000, now, principal.id, now);
  if (!job) return;

  const id = String(job.id);
  const jobProviderId = String(job.provider ?? "mock");

  try {
    const parameters = parseImageInput(JSON.parse(String(job.input)));
    const sourceImageBuffer = resolveSourceImageBuffer(principal.id, parameters);
    const provider = imageProvider();

    // A persisted job belongs to its original provider. Never turn a demo
    // job into a real dispatch (or a real job into a demo) after restart.
    if (jobProviderId !== provider.id || (jobProviderId === "mock") !== provider.simulated) {
      failAndRefund(principal, id, claim, "El proveedor de imágenes cambió antes de completar el trabajo");
      return;
    }

    if (provider.simulated) {
      renewLease(id, claim, 35, "generating");
      const { bytes, metadata } = await renderImage(provider, parameters, sourceImageBuffer);
      transaction(db => {
        if (!db.prepare("SELECT 1 FROM image_jobs WHERE id = ? AND state = 'processing' AND claim = ?").get(id, claim)) return;
        if (!chargeInTransaction(db, principal, "image")) {
          throw new HttpError(402, "El saldo cambió antes de completar la generación");
        }
        const image = saveImage(principal.id, bytes, metadata, db);
        db.prepare(`
          UPDATE image_jobs
          SET state = 'completed', stage = 'completed', progress = 100, image_id = ?,
              claim = NULL, lease_until = NULL, credit_held = 0, updated_ms = ?
          WHERE id = ?
        `).run(image, Date.now(), id);
      });
      return;
    }

    // Live ComfyUI path with persistent external_id recovery
    if (!provider.submit || !provider.poll) {
      failAndRefund(principal, id, claim, "El proveedor no admite cola persistente");
      return;
    }

    const startTime = performance.now();
    let promptId = typeof job.external_id === "string" && job.external_id ? job.external_id : null;
    // Keep the submitted request unchanged for idempotency. An old job with an
    // external_id but no saved automatic seed cannot truthfully claim seed 0.
    let seed = typeof job.resolved_seed === "number" ? job.resolved_seed : parameters.seed ?? null;

    if (!promptId) {
      // Persist the reservation and dispatch intent before the first upstream
      // side effect. A hold without a durable external_id may mean ComfyUI
      // accepted a request whose acknowledgement was lost in a process crash.
      // ComfyUI provides no persisted client idempotency key to deduplicate it.
      const reserved = transaction(db => {
        const activeRow = db.prepare("SELECT credit_held FROM image_jobs WHERE id = ? AND claim = ? AND state = 'processing'").get(id, claim);
        if (!activeRow) return null;
        if (activeRow.credit_held) return "uncertain" as const;
        const debit = chargeInTransaction(db, principal, "image");
        if (!debit) throw new HttpError(402, "El saldo cambió antes de iniciar la generación");
        const dispatchTime = Date.now();
        db.prepare(`
          UPDATE image_jobs SET credit_held = 1, credit_period = ?, credit_cost = ?, stage = 'submitting', progress = 10,
              updated_ms = ?, lease_until = ?
          WHERE id = ? AND claim = ?
        `).run(debit.period, debit.cost, dispatchTime, dispatchTime + 20_000, id, claim);
        return "reserved" as const;
      });
      if (!reserved) return;
      if (reserved === "uncertain") {
        failAndRefund(principal, id, claim, "No se pudo confirmar el envío anterior a ComfyUI. No se reintentó automáticamente; revisa la cola del proveedor antes de repetir.");
        return;
      }

      const submitted = await provider.submit({
        positivePrompt: parameters.prompt,
        negativePrompt: parameters.negative_prompt,
        width: parameters.width,
        height: parameters.height,
        stylePreset: parameters.style_preset,
        seed: parameters.seed,
        steps: parameters.steps,
        cfg: parameters.cfg,
        samplerName: parameters.sampler_name,
        scheduler: parameters.scheduler,
        operation: parameters.operation,
        workflow: parameters.workflow,
        denoise: parameters.denoise,
        sourceImageBuffer,
      });
      promptId = submitted.promptId;
      seed = submitted.seed;

      // Record the upstream job and its effective seed in one durable update.
      const stillClaimed = database().prepare(`
        UPDATE image_jobs SET external_id = ?, resolved_seed = ?, stage = 'queued', progress = 20, lease_until = ?, updated_ms = ?
        WHERE id = ? AND claim = ? AND state = 'processing'
      `).run(promptId, seed, Date.now() + 20_000, Date.now(), id, claim);
      if (!stillClaimed.changes) {
        if (provider.cancel) void provider.cancel(promptId).catch(() => undefined);
        return;
      }
    }

    // Poll loop with lease renewal and cancellation awareness
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const poll = await provider.poll(promptId);
      if (poll.state === "failed") {
        failAndRefund(principal, id, claim, poll.error || "ComfyUI no pudo completar la generación");
        return;
      }
      if (poll.state === "completed" && poll.imageBuffer) {
        const { bytes, metadata } = await buildImageMetadata(
          provider, parameters, poll.imageBuffer, seed, promptId, (performance.now() - startTime) / 1000,
        );
        transaction(db => {
          if (!db.prepare("SELECT 1 FROM image_jobs WHERE id = ? AND state = 'processing' AND claim = ?").get(id, claim)) return;
          const image = saveImage(principal.id, bytes, metadata, db);
          db.prepare(`
            UPDATE image_jobs
            SET state = 'completed', stage = 'completed', progress = 100, image_id = ?,
                claim = NULL, lease_until = NULL, credit_held = 0, updated_ms = ?
            WHERE id = ?
          `).run(image, Date.now(), id);
        });
        return;
      }
      if (!renewLease(id, claim, poll.progress, poll.stage)) {
        // Cancelled concurrently
        return;
      }
      await sleep(1_000);
    }

    failAndRefund(principal, id, claim, "ComfyUI agotó el tiempo de generación");
  } catch (issue) {
    const message = issue instanceof HttpError || issue instanceof ProviderError
      ? issue.message
      : "No se pudo completar la generación";
    failAndRefund(principal, id, claim, message);
  }
}

export async function cancelJob(principal: Principal, id: string | null) {
  if (!id) throw new HttpError(404, "No hay un trabajo activo con ese identificador");
  const cancelled = transaction(db => {
    const row = db.prepare(`
      SELECT id, provider, external_id, credit_held, credit_period, credit_cost
      FROM image_jobs
      WHERE id = ? AND principal_id = ? AND state IN ('pending','processing')
    `).get(id, principal.id);
    if (!row) return null;
    if (row.credit_held && row.credit_period !== null && Number(row.credit_cost) > 0) {
      refundHeldInTransaction(db, principal, { period: Number(row.credit_period), cost: Number(row.credit_cost) });
    }
    db.prepare(`
      UPDATE image_jobs
      SET state = 'failed', stage = 'cancelled', progress = 0, error = 'Generación cancelada',
          claim = NULL, lease_until = NULL, credit_held = 0, updated_ms = ?
      WHERE id = ? AND principal_id = ?
    `).run(Date.now(), id, principal.id);
    return {
      provider: String(row.provider ?? "mock"),
      externalId: typeof row.external_id === "string" ? row.external_id : null,
    };
  });

  if (!cancelled) throw new HttpError(404, "No hay un trabajo activo con ese identificador");

  if (cancelled.provider !== "mock" && cancelled.externalId) {
    try {
      const provider = imageProvider();
      if (provider.id === cancelled.provider && provider.cancel) await provider.cancel(cancelled.externalId);
    } catch {
      // Best-effort upstream cancellation; local state and credit refund already committed
    }
  }
}
