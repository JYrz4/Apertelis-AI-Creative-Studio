import { HttpError } from "./errors";

// The browser's Host header selects an authority, it does not establish trust.
// Local operation is HTTP on a literal loopback authority. An operator who
// terminates HTTPS on a proxy may opt in to precisely one canonical origin.
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/i;

function loopbackHost(host: string) {
  const match = LOOPBACK.exec(host);
  return Boolean(match && (!match[2] || Number(match[2]) <= 65535));
}

function configuredOrigin(value: string) {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new HttpError(503, "Origen de despliegue no válido"); }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !url.hostname || url.hostname.includes("*") ||
      !(url.protocol === "https:" || (url.protocol === "http:" && loopbackHost(url.host)))) {
    throw new HttpError(503, "Origen de despliegue no válido");
  }
  return url;
}

export function trustedRequestOrigin(headers: Headers): string {
  const host = headers.get("host")?.toLowerCase();
  if (!host) throw new HttpError(403, "Host no permitido");
  const configured = process.env.LUMORA_TRUSTED_ORIGIN;
  if (configured !== undefined && configured !== "") {
    const trusted = configuredOrigin(configured);
    const defaultPort = trusted.protocol === "https:" ? "443" : "80";
    if (host !== trusted.host && (trusted.port || host !== `${trusted.hostname}:${defaultPort}`)) {
      throw new HttpError(403, "Host no permitido");
    }
    return trusted.origin;
  }
  if (!loopbackHost(host)) throw new HttpError(403, "Host no permitido");
  return new URL(`http://${host}`).origin;
}

export function enforceRequestOrigin(headers: Headers): string {
  const expected = trustedRequestOrigin(headers);
  const origin = headers.get("origin");
  if (headers.get("sec-fetch-site") === "cross-site" || (origin !== null && origin !== expected)) {
    throw new HttpError(403, "Origen no permitido");
  }
  return expected;
}
