import { NextResponse, type NextRequest } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { database, transaction } from "./db";
import { balance } from "./tokens";

import { limit } from "./rate-limit";
import { HttpError } from "./errors";
import { checkOrigin, privateJson, readJson } from "./http";

const USER_COOKIE = "lumora_session";
const GUEST_COOKIE = "lumora_guest";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type Principal = {
  id: number;
  user_id: number | null;
  name: string | null;
  email: string | null;
  role: "free" | "admin" | null;
};

function lookup(req: NextRequest, cookie: string) {
  const token = req.cookies.get(cookie)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  return database().prepare(`
    SELECT p.id, p.user_id, u.name, u.email, u.role
    FROM sessions s JOIN principals p ON p.id = s.principal_id
    LEFT JOIN users u ON u.id = p.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hash(token), Date.now()) as Principal | undefined;
}

export function requirePrincipal(req: NextRequest) {
  checkOrigin(req);
  const principal = lookup(req, USER_COOKIE) ?? lookup(req, GUEST_COOKIE);
  if (!principal) throw new HttpError(401, "Se requiere una sesion");
  return principal;
}

function issueSession(req: NextRequest, response: NextResponse, name: string, id: number, maxAge: number) {
  const token = randomBytes(32).toString("hex");
  database().prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  database().prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(hash(token), id, Date.now() + maxAge * 1000);
  response.cookies.set(name, token, {
    httpOnly: true, sameSite: "lax", secure: checkOrigin(req).startsWith("https:"),
    path: "/", maxAge,
  });
}

export function profile(principal: Principal) {
  const credits = balance(principal);
  const chatMode = process.env.LUMORA_CHAT_MODE ?? process.env.LUMORA_AI_MODE ?? "mock";
  const imageMode = process.env.LUMORA_IMAGE_MODE ?? process.env.LUMORA_AI_MODE ?? "mock";
  const chatProvider = chatMode === "mock" ? "mock" : (process.env.LUMORA_CHAT_PROVIDER ?? "groq");
  return {
    id: principal.user_id === null ? "guest" : String(principal.user_id),
    name: principal.name ?? "Invitado",
    email: principal.email ?? "",
    ...credits,
    tokens: credits.tokensRemaining,
    chatSimulated: chatMode === "mock",
    imageSimulated: imageMode === "mock",
    chatProvider,
    avatar: "",
  };
}

export async function updateDisplayName(req: NextRequest) {
  checkOrigin(req);
  const principal = requirePrincipal(req);
  if (principal.user_id === null) throw new HttpError(403, "Inicia sesión para cambiar el nombre.");
  const body = await readJson(req, 2048) as { name?: unknown; expectedUserId?: unknown } | null;
  // A stale tab must not rename an account opened elsewhere in this browser.
  if (body?.expectedUserId !== String(principal.user_id)) {
    throw new HttpError(409, "La sesión ha cambiado. Recarga la página.");
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) throw new HttpError(400, "Escribe un nombre de entre 1 y 80 caracteres.");
  limit("profile:" + principal.id, 12);
  const result = database().prepare("UPDATE users SET name = ? WHERE id = ?").run(name, principal.user_id);
  if (!result.changes) throw new HttpError(409, "No se pudo actualizar el perfil.");
  return privateJson({ name });
}

export function guestProfile(req: NextRequest) {
  checkOrigin(req);
  const existing = lookup(req, USER_COOKIE) ?? lookup(req, GUEST_COOKIE);
  if (existing) return privateJson({ user: profile(existing) });
  limit("guest-creation", 20, 86_400_000);
  return transaction(db => {
    const id = Number(db.prepare("INSERT INTO principals DEFAULT VALUES").run().lastInsertRowid);
    const principal: Principal = { id, user_id: null, name: null, email: null, role: null };
    const response = privateJson({ user: profile(principal) });
    issueSession(req, response, GUEST_COOKIE, id, 30 * 24 * 3600);
    return response;
  });
}

export async function readCredentials(req: NextRequest, register = false) {
  checkOrigin(req);
  limit(register ? "register" : "login", register ? 12 : 30);
  const body = await readJson(req, 2048) as { name?: unknown; email?: unknown; password?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      Buffer.byteLength(password) > 72 || !password ||
      (register && (Array.from(password).length < 10 || !name || name.length > 80))) {
    throw new HttpError(400, "Revisa nombre, correo y contrasena (minimo 10 caracteres al registrarse)");
  }
  return { name, email, password };
}

export async function register(req: NextRequest) {
  const { name, email, password } = await readCredentials(req, true);
  const passwordHash = await bcrypt.hash(password, 12);
  transaction(db => {
    const user = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING")
      .run(name, email, passwordHash);
    if (!user.changes) throw new HttpError(409, "Correo ya registrado");
    db.prepare("INSERT INTO principals (user_id) VALUES (?)").run(user.lastInsertRowid);
  });
  return privateJson({ ok: true }, 201);
}

export async function login(req: NextRequest) {
  const { email, password } = await readCredentials(req);
  const user = database().prepare(`
    SELECT p.id, p.user_id, u.name, u.email, u.role, u.password_hash
    FROM users u JOIN principals p ON p.user_id = u.id WHERE u.email = ?
  `).get(email) as (Principal & { password_hash: string }) | undefined;
  const matches = await bcrypt.compare(password, user?.password_hash ?? "$2b$12$692sMPBOB82mg6K4jaGHE.SdMiUQdeZIfMb32pptTQMkm7rq2xAIq");
  if (!user || !matches) throw new HttpError(401, "Credenciales no validas");
  return transaction(() => {
    revoke(req);
    const response = privateJson({ user: profile(user) });
    issueSession(req, response, USER_COOKIE, user.id, 2 * 3600);
    return response;
  });
}

function revoke(req: NextRequest) {
  const token = req.cookies.get(USER_COOKIE)?.value;
  if (token) database().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
}

export function logout(req: NextRequest) {
  checkOrigin(req);
  revoke(req);
  const response = privateJson({ ok: true });
  response.cookies.set(USER_COOKIE, "", {
    httpOnly: true, sameSite: "lax", secure: checkOrigin(req).startsWith("https:"), path: "/", maxAge: 0,
  });
  return response;
}

export function logoutAll(req: NextRequest) {
  checkOrigin(req);
  const principal = requirePrincipal(req);
  if (principal.user_id === null) {
    throw new HttpError(403, "Inicia sesión para revocar todas las sesiones.");
  }
  const removed = database().prepare("DELETE FROM sessions WHERE principal_id = ?").run(principal.id);
  const response = privateJson({ ok: true, revoked: Number(removed.changes) });
  response.cookies.set(USER_COOKIE, "", {
    httpOnly: true, sameSite: "lax", secure: checkOrigin(req).startsWith("https:"), path: "/", maxAge: 0,
  });
  return response;
}
