import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { checkOrigin, privateJson, readJson, respondError } from "@/lib/server/http";
import { createPrompt, deletePrompt, importPrompts, listPrompts, updatePrompt } from "@/lib/server/repositories/prompts";

export function GET(req: NextRequest) {
  try {
    const owner = requirePrincipal(req).id;
    const params = req.nextUrl.searchParams;
    return privateJson({
      prompts: listPrompts(owner, {
        category: params.get("category"),
        q: params.get("q"),
        favoriteOnly: params.get("favorite") === "1",
      }),
    });
  } catch (error) {
    return respondError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    const body = await readJson(req, 128_000) as { import?: unknown } | null;
    if (body && typeof body === "object" && "import" in body && Array.isArray(body.import)) {
      const prompts = importPrompts(owner, body.import);
      return privateJson({ prompts, count: prompts.length }, 201);
    }
    const prompt = createPrompt(owner, body);
    return privateJson({ prompt }, 201);
  } catch (error) {
    return respondError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    const prompt = updatePrompt(owner, await readJson(req, 32_768));
    return privateJson({ prompt });
  } catch (error) {
    return respondError(error);
  }
}

export function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    const id = req.nextUrl.searchParams.get("id");
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) throw new HttpError(400, "Identificador de plantilla no válido");
    deletePrompt(owner, id);
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
