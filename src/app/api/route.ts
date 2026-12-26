import { NextResponse, type NextRequest } from "next/server";
import { checkOrigin, respondError } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  try {
    checkOrigin(req);
    return NextResponse.json({
      status: "ok",
      app: "Lumora",
    });
  } catch (error) {
    return respondError(error);
  }
}