import { SmsError } from "./errors";
import type { ConfigSource, HttpEvent, ProviderName } from "./types";

export interface TransportOptions {
  /** Custom fetch (tests, proxies). Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Total time for one attempt, in ms. Default 30 000. */
  timeoutMs?: number;
  /**
   * Retries when the connection could not be opened (DNS failure, refused,
   * connect timeout). Nothing reached the provider, so a retry cannot send a
   * message twice. Default 2.
   */
  connectRetries?: number;
  /** Delay between connect retries, in ms. Default 1000. */
  retryDelayMs?: number;
  /** Called after every HTTP attempt. URLs are redacted. */
  onHttp?: (event: HttpEvent) => void;
}

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number | undefined | null>;
  form?: Record<string, string | number | undefined | null>;
  json?: unknown;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  text: string;
  /** Parsed JSON body, or undefined when the body is not JSON. */
  json: unknown;
}

const CONNECT_ERROR_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);

export async function resolveConfig<T>(source: ConfigSource<T>): Promise<T> {
  return typeof source === "function" ? await (source as () => T | Promise<T>)() : source;
}

/** Replace every secret in a string with "***". */
export function redact(text: string, secrets: Array<string | undefined | null>): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("***");
  }
  return out;
}

/** Deep-copy JSON-like data, replacing secrets in strings and removing given keys. */
export function redactValue(
  value: unknown,
  secrets: Array<string | undefined | null>,
  dropKeys: string[] = [],
): unknown {
  if (typeof value === "string") return redact(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, secrets, dropKeys));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // defineProperty: a "__proto__" key from a response stays a plain property.
      Object.defineProperty(out, k, {
        value: dropKeys.includes(k) ? "[redacted]" : redactValue(v, secrets, dropKeys),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, "");
}

function errorCode(err: unknown): string | undefined {
  let e: any = err;
  for (let i = 0; i < 4 && e; i++) {
    if (typeof e.code === "string") return e.code;
    e = e.cause;
  }
  return undefined;
}

function compact(record: Record<string, string | number | undefined | null>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v !== undefined && v !== null && v !== "") out[k] = String(v);
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Perform one provider request with timeout and connect-only retries.
 * Never throws for HTTP error statuses: the caller parses the response.
 * Throws SmsError("network" | "timeout") when no response arrives.
 */
export async function httpRequest(
  provider: ProviderName,
  req: HttpRequest,
  options: TransportOptions,
  secrets: Array<string | undefined | null>,
): Promise<HttpResponse> {
  const doFetch = options.fetch ?? globalThis.fetch;
  if (typeof doFetch !== "function") {
    throw new SmsError("not_configured", "No fetch implementation available (Node 18+ required).", { provider });
  }
  const timeoutMs = options.timeoutMs ?? 30_000;
  const retries = Math.max(0, options.connectRetries ?? 2);
  const retryDelayMs = options.retryDelayMs ?? 1000;

  const url = new URL(req.url);
  // API keys travel in headers / bodies: never over plain HTTP (except to a local test server).
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new SmsError("not_configured", `${provider} base URL must use https (got ${url.protocol}//${url.host}).`, { provider });
  }
  if (req.query) for (const [k, v] of Object.entries(compact(req.query))) url.searchParams.set(k, v);

  const headers: Record<string, string> = { Accept: "application/json", ...req.headers };
  let body: string | undefined;
  if (req.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(compact(req.form)).toString();
  } else if (req.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(req.json);
  }

  const safeUrl = redact(url.toString(), secrets);

  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      const res = await doFetch(url.toString(), {
        method: req.method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let json: unknown;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = undefined;
      }
      options.onHttp?.({
        provider,
        method: req.method,
        url: safeUrl,
        status: res.status,
        durationMs: Date.now() - started,
        attempt,
      });
      // Secrets are removed from the parsed body too, so `raw` never carries an echoed key.
      return { status: res.status, ok: res.ok, text: redact(text, secrets), json: redactValue(json, secrets) };
    } catch (err: any) {
      const code = errorCode(err);
      const isConnect = !!code && CONNECT_ERROR_CODES.has(code);
      const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
      options.onHttp?.({
        provider,
        method: req.method,
        url: safeUrl,
        status: null,
        durationMs: Date.now() - started,
        attempt,
        error: code ?? err?.name ?? "error",
      });

      if (isConnect && attempt <= retries) {
        await sleep(retryDelayMs);
        continue;
      }
      const host = url.host;
      if (isConnect) {
        throw new SmsError("network", `Could not reach ${host} (${code}).`, {
          provider,
          retryable: true,
          deliveryUncertain: false,
          cause: err,
        });
      }
      if (isTimeout) {
        throw new SmsError("timeout", `${host} did not respond within ${timeoutMs / 1000}s.`, {
          provider,
          retryable: false,
          deliveryUncertain: true,
          cause: err,
        });
      }
      throw new SmsError("network", `Request to ${host} failed: ${redact(code ?? err?.message ?? "unknown error", secrets)}.`, {
        provider,
        retryable: false,
        // The connection may have opened and the request may have been read.
        deliveryUncertain: true,
        cause: err,
      });
    }
  }
}

/** Parse a number from a provider value like "125.500000". */
export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Replace [[fname]] / [[lname]] placeholders. */
export function renderTemplate(text: string, vars: { firstName?: string; lastName?: string }): string {
  return text.replace(/\[\[fname\]\]/g, vars.firstName ?? "").replace(/\[\[lname\]\]/g, vars.lastName ?? "");
}
