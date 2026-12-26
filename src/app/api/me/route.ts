import type { NextRequest } from "next/server";
import { respondError } from "@/lib/server/http";
import { guestProfile, updateDisplayName } from "@/lib/server/auth";

export function GET(req: NextRequest) {
  try {
    return guestProfile(req);
  } catch (error) {
    return respondError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    return await updateDisplayName(req);
  } catch (error) {
    return respondError(error);
  }
}
