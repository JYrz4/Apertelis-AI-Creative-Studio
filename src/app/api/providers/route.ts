import type { NextRequest } from "next/server";
import { providerOverview } from "@/lib/server/ai";
import { requirePrincipal } from "@/lib/server/auth";
import { privateJson, respondError } from "@/lib/server/http";
import { limit } from "@/lib/server/rate-limit";

export async function GET(req: NextRequest) {
  try {
    const principal = requirePrincipal(req);
    const diagnose = req.nextUrl.searchParams.get("diagnose") === "1";
    if (diagnose) limit("providers-diagnose:" + principal.id, 10);
    return privateJson(await providerOverview(diagnose));
  } catch (error) {
    return respondError(error);
  }
}
