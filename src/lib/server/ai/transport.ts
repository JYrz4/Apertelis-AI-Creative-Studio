import { ProviderError } from "./contracts";

export function validateLoopbackUrl(raw: string, allowedPaths: string[] | null, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProviderError("provider_config", `URL de ${label} no válida`);
  }
  if (!["http:", "https:"].includes(url.protocol) ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) {
    throw new ProviderError("provider_config", `${label} requiere una URL de loopback sin credenciales`);
  }
  if (allowedPaths && !allowedPaths.includes(url.pathname)) {
    throw new ProviderError("provider_config", `La ruta de ${label} no es válida`);
  }
  return url;
}

function mapUpstreamStatus(status: number, provider: string): ProviderError {
  if (status === 429) {
    return new ProviderError("provider_unavailable", provider + " alcanzó su cuota o límite de solicitudes");
  }
  if (status === 404) {
    return new ProviderError("provider_response", provider + " no encontró el servicio o modelo configurado");
  }
  if (status === 401 || status === 403) {
    return new ProviderError("provider_response", provider + " rechazó la autorización");
  }
  const unavailable = status >= 500;
  return new ProviderError(unavailable ? "provider_unavailable" : "provider_response", provider + " rechazó la solicitud");
}

export async function fetchProvider<T>(
  url: string | URL,
  options: RequestInit & { signal: AbortSignal },
  parse: (response: Response) => Promise<T>,
  provider: string,
) {
  try {
    const response = await fetch(url, { ...options, redirect: "error", cache: "no-store" });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw mapUpstreamStatus(response.status, provider);
    }
    try {
      return await parse(response);
    } catch (error) {
      if (options.signal.aborted || error instanceof ProviderError) throw error;
      throw new ProviderError("provider_response", "Respuesta no valida de " + provider);
    }
  } catch (error) {
    if (options.signal.aborted) throw new ProviderError("provider_timeout", provider + " no respondio a tiempo");
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("provider_unavailable", provider + " no esta disponible");
  }
}

export async function openProviderStream(
  url: string | URL,
  options: RequestInit & { signal: AbortSignal },
  provider: string,
): Promise<Response> {
  try {
    const response = await fetch(url, { ...options, redirect: "error", cache: "no-store" });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw mapUpstreamStatus(response.status, provider);
    }
    if (!response.body) {
      throw new ProviderError("provider_response", provider + " no devolvió un flujo válido");
    }
    return response;
  } catch (error) {
    if (options.signal.aborted) throw new ProviderError("provider_timeout", provider + " no respondio a tiempo");
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("provider_unavailable", provider + " no esta disponible");
  }
}

export async function* parseSSEData(response: Response, signal: AbortSignal): AsyncGenerator<string, void, void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  const fields: string[] = [];
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        signal.throwIfAborted();
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
        buffer = buffer.slice(newlineIndex + 1);
        if (line === "" && fields.length) {
          const data = fields.join("\n").trim();
          fields.length = 0;
          if (data) yield data;
        } else if (line.startsWith("data:") || line === "data") {
          fields.push(line.slice(5).replace(/^ /, ""));
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }
    const remainder = (buffer + decoder.decode()).replace(/\r$/, "").trim();
    if (remainder.startsWith("data:")) fields.push(remainder.slice(5).replace(/^ /, ""));
    const data = fields.join("\n").trim();
    if (data) yield data;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export async function* parseNDJSONLines(response: Response, signal: AbortSignal): AsyncGenerator<unknown, void, void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        signal.throwIfAborted();
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (line) {
          yield JSON.parse(line) as unknown;
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }
    const remainder = (buffer + decoder.decode()).trim();
    if (remainder) {
      yield JSON.parse(remainder) as unknown;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export async function readBytes(response: Response, maxBytes: number) {
  const announced = Number(response.headers.get("content-length"));
  if (!response.body || announced > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new ProviderError("provider_response", "Respuesta del proveedor fuera de los limites");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, length);
    length += value.byteLength;
    if (length > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw new ProviderError("provider_response", "Respuesta del proveedor fuera de los limites");
    }
    chunks.push(value);
  }
}

export async function readProviderJson(response: Response) {
  return JSON.parse((await readBytes(response, 1_048_576)).toString("utf8")) as unknown;
}
