import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { checkOrigin, privateJson, readJson, respondError } from "@/lib/server/http";
import { createImage } from "@/lib/server/services/images";

export const maxDuration = 180;

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    return privateJson(await createImage(principal, await readJson(req, 36_864)));
  } catch (error) {
    return respondError(error);
  }
}
