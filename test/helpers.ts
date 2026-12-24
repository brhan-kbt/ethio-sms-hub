import { vi } from "vitest";

export interface Captured {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  form: URLSearchParams | null;
  json: any;
}

type Reply = { status?: number; body?: unknown; raw?: string } | Error;

/** A fetch that answers from a queue (or one fixed reply) and records requests. */
export function mockFetch(...replies: Reply[]) {
  const calls: Captured[] = [];
  const queue = [...replies];
  const fn = vi.fn(async (input: any, init: any = {}) => {
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k, String(v)]));
    const ct = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    const body = init.body as string | undefined;
    calls.push({
      url: new URL(String(input)),
      method: init.method ?? "GET",
      headers,
      body,
      form: ct.includes("urlencoded") && body ? new URLSearchParams(body) : null,
      json: ct.includes("json") && body ? JSON.parse(body) : undefined,
    });
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply instanceof Error) throw reply;
    const text = reply.raw ?? (reply.body === undefined ? "" : JSON.stringify(reply.body));
    return new Response(text, { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

/** Error shaped like undici's connection failures. */
export function connectError(code = "UND_ERR_CONNECT_TIMEOUT"): Error {
  return Object.assign(new TypeError("fetch failed"), { cause: { code } });
}

export const fast = { retryDelayMs: 0 };
