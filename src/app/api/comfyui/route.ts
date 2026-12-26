import type { NextRequest } from "next/server";
import { imageProviderStatus } from "@/lib/server/ai";
import { requirePrincipal } from "@/lib/server/auth";
import { privateJson, respondError } from "@/lib/server/http";
import { limit } from "@/lib/server/rate-limit";

export async function GET(req: NextRequest) {
  try {
    const principal = requirePrincipal(req);
    limit("image-status:" + principal.id, 10);
    return privateJson(await imageProviderStatus());
  } catch (error) {
    return respondError(error);
  }
}
