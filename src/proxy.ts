import { NextResponse, type NextRequest } from "next/server";
import { HttpError } from "@/lib/server/errors";
import { trustedRequestOrigin } from "@/lib/server/origin-policy";

// Validate the authority before serving UI/assets. Every API route enforces
// the origin policy in its handler instead: Next's proxy body cloning can
// buffer/truncate requests before their streaming application-level limits.
export function proxy(request: NextRequest) {
  try {
    trustedRequestOrigin(request.headers);
    return NextResponse.next();
  } catch (error) {
    return NextResponse.json({ error: error instanceof HttpError ? error.message : "Origen no permitido" }, {
      status: error instanceof HttpError ? error.status : 403,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}

export const config = { matcher: ["/((?!api(?:/|$)).*)"] };
