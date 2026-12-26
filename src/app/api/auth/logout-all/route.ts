import type { NextRequest } from "next/server";
import { logoutAll } from "@/lib/server/auth";
import { respondError } from "@/lib/server/http";

export function POST(req: NextRequest) {
  try {
    return logoutAll(req);
  } catch (error) {
    return respondError(error);
  }
}
