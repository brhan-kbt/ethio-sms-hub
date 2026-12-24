import { createHash, timingSafeEqual } from "node:crypto";
import type { DeliveryStatus } from "../types";

/** Map a provider status word to a DeliveryStatus. */
export function normalizeDeliveryStatus(value: unknown): DeliveryStatus {
  const s = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^message\./, "");
  switch (s) {
    case "queued":
    case "accepted":
    case "pending":
    case "processing":
    case "sending":
      return "queued";
    case "sent":
    case "submitted":
    case "success": // GeezSMS callback "message_status"
      return "sent";
    case "delivered":
    case "delivrd":
      return "delivered";
    case "undelivered":
    case "undeliv":
    case "undeliverable":
      return "undelivered";
    case "failed":
    case "rejected":
    case "rejectd":
    case "error":
      return "failed";
    case "expired":
      return "expired";
    default:
      return "unknown";
  }
}

const RANK: Record<DeliveryStatus, number> = {
  unknown: 0,
  queued: 1,
  sent: 2,
  delivered: 3,
  undelivered: 3,
  failed: 3,
  expired: 3,
};

/**
 * Whether `next` should replace `current`. Reports can arrive out of order;
 * a late "sent" must not overwrite "delivered".
 */
export function shouldReplaceStatus(current: DeliveryStatus | null | undefined, next: DeliveryStatus): boolean {
  return RANK[next] > RANK[current ?? "unknown"];
}

export function isFinalStatus(status: DeliveryStatus): boolean {
  return RANK[status] === 3;
}

/**
 * Constant-time check of a webhook secret (e.g. the {secret} part of
 * /webhooks/iconic-sms/{secret}). None of the providers sign webhooks, so put
 * a long random secret in the URL you register and check it here.
 */
export function verifyWebhookSecret(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  // Compare fixed-length digests so neither the content nor the length leaks through timing.
  const a = createHash("sha256").update(String(provided)).digest();
  const b = createHash("sha256").update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

export function parseBody(body: unknown): Record<string, any> | null {
  if (body == null) return null;
  if (typeof body === "string") {
    const t = body.trim();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch {
      // application/x-www-form-urlencoded or query string
      return Object.fromEntries(new URLSearchParams(t));
    }
  }
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (typeof body === "object") return body as Record<string, any>;
  return null;
}

export function toDate(value: unknown): Date | null {
  if (value == null || value === "") return null;
  // "2026-10-01 10:00:01.000000" (no zone) is treated as UTC.
  const s = String(value);
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? null : d;
}
