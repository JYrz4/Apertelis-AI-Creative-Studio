import type { NextRequest } from "next/server";
import { respondError } from "@/lib/server/http";
import { login } from "@/lib/server/auth";

export async function POST(req: NextRequest) {
  try {
    return await login(req);
  } catch (error) {
    return respondError(error);
  }
}
