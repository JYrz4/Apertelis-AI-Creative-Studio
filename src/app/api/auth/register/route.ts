import type { NextRequest } from "next/server";
import { respondError } from "@/lib/server/http";
import { register } from "@/lib/server/auth";

export async function POST(req: NextRequest) {
  try {
    return await register(req);
  } catch (error) {
    return respondError(error);
  }
}
