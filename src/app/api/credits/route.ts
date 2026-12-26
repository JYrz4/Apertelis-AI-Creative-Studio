import type { NextRequest } from "next/server";
import { privateJson, respondError } from "@/lib/server/http";
import { requirePrincipal } from "@/lib/server/auth";
import { balance } from "@/lib/server/tokens";

export function GET(req: NextRequest) {
  try {
    return privateJson(balance(requirePrincipal(req)));
  } catch (error) {
    return respondError(error);
  }
}
