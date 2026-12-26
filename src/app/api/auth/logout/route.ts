import type { NextRequest } from "next/server";
import { respondError } from "@/lib/server/http";
import { logout } from "@/lib/server/auth";

export async function POST(req: NextRequest) {
  try {
    return await logout(req);
  } catch (error) {
    return respondError(error);
  }
}
