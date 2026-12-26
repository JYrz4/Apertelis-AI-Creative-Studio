import { after, type NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { checkOrigin, privateJson, readJson, respondError } from "@/lib/server/http";
import { cancelJob, jobsFor, processJob, submitJob } from "@/lib/server/services/image-jobs";
import { balance } from "@/lib/server/tokens";

export function GET(req: NextRequest) {
  try {
    const principal = requirePrincipal(req);
    const jobs = jobsFor(principal.id);
    if (jobs.some(job => job.status === "pending" || job.status === "processing")) after(() => processJob(principal));
    return privateJson({ jobs, ...balance(principal) });
  } catch (error) {
    return respondError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const id = submitJob(principal, req.headers.get("idempotency-key"), await readJson(req, 36_864));
    after(() => processJob(principal));
    return privateJson({ id }, 202);
  } catch (error) {
    return respondError(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    await cancelJob(requirePrincipal(req), req.nextUrl.searchParams.get("id"));
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
