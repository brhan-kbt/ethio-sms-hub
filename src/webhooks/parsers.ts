import type { DeliveryReport, ProviderName } from "../types";
import { normalizeDeliveryStatus, parseBody, toDate } from "./status";

const digits = (v: unknown) => (v == null || v === "" ? null : String(v).replace(/\D/g, "") || null);

/**
 * IconicSMS webhook (POST JSON, configured in the dashboard):
 * { type: "message.delivered", created_at, livemode, data: { object: "message", id, status, to,
 *   delivered_at, sent_at, undelivered_at, expired_at, last_dlr_status, … } }
 * Returns null for events that are not about a message.
 */
export function parseIconicWebhook(body: unknown): DeliveryReport | null {
  const payload = parseBody(body);
  const data = payload?.data;
  if (!payload || !data || typeof data !== "object" || !data.id) return null;
  if (data.object && data.object !== "message") return null;

  const status = normalizeDeliveryStatus(data.status ?? payload.type);
  const at =
    status === "delivered"
      ? data.delivered_at
      : status === "undelivered"
        ? data.undelivered_at
        : status === "expired"
          ? data.expired_at
          : status === "sent"
            ? data.sent_at
            : payload.created_at;
  const failed = status === "failed" || status === "undelivered" || status === "expired";

  return {
    provider: "iconic",
    messageId: String(data.id),
    status,
    providerStatus: data.last_dlr_status ?? data.status ?? null,
    to: digits(data.to),
    occurredAt: toDate(at) ?? toDate(payload.created_at),
    errorReason: failed ? String(data.last_dlr_status ?? data.error ?? data.status ?? "failed") : null,
    raw: payload,
  };
}

/**
 * GeezSMS callback (the `callback` URL given when sending). Documented sample:
 * { message_status: "success", log: "async <uuid>", phone, message, api_log_id }
 * "success" is reported as "sent": GeezSMS does not say it means delivered.
 */
export function parseGeezCallback(body: unknown): DeliveryReport | null {
  const payload = parseBody(body);
  if (!payload) return null;
  const id = payload.api_log_id ?? payload.id;
  if (id == null || id === "") return null;
  const status = normalizeDeliveryStatus(payload.message_status ?? payload.status);
  return {
    provider: "geez",
    messageId: String(id),
    status,
    providerStatus: payload.message_status ?? payload.status ?? null,
    to: digits(payload.phone ?? payload.to),
    occurredAt: toDate(payload.created_at ?? payload.date),
    errorReason: status === "failed" ? String(payload.msg ?? payload.message_status ?? "failed") : null,
    raw: payload,
  };
}

/**
 * AfroMessage status callback (statusCallback / callback URL, called with query
 * parameters or JSON). The payload format is not documented; this reads the
 * common field names and keeps everything in `raw`.
 */
export function parseAfroCallback(body: unknown): DeliveryReport | null {
  const payload = parseBody(body);
  if (!payload) return null;
  const id = payload.message_id ?? payload.messageId ?? payload.id ?? payload.uid;
  if (id == null || id === "") return null;
  const rawStatus = payload.status ?? payload.message_status ?? payload.dlr_status ?? payload.state;
  const status = normalizeDeliveryStatus(rawStatus);
  return {
    provider: "afro",
    messageId: String(id),
    status,
    providerStatus: rawStatus != null ? String(rawStatus) : null,
    to: digits(payload.to ?? payload.phone ?? payload.recipient),
    occurredAt: toDate(payload.updated_at ?? payload.date ?? payload.timestamp),
    errorReason: status === "failed" || status === "undelivered" ? String(payload.error ?? rawStatus ?? "failed") : null,
    raw: payload,
  };
}

/**
 * Parse a delivery report from any provider. Pass `provider` when you know it
 * (e.g. one webhook URL per provider); otherwise it is detected from the body:
 * IconicSMS sends `{ type: "message.*", data: { object: "message" } }`, GeezSMS
 * sends `api_log_id` / `message_status`, anything else is read as AfroMessage.
 */
export function parseDeliveryReport(body: unknown, provider?: ProviderName): DeliveryReport | null {
  if (provider === "iconic") return parseIconicWebhook(body);
  if (provider === "geez") return parseGeezCallback(body);
  if (provider === "afro") return parseAfroCallback(body);

  const payload = parseBody(body);
  if (!payload) return null;
  const data = payload.data;
  const looksIconic =
    (typeof payload.type === "string" && payload.type.startsWith("message.")) ||
    (data && typeof data === "object" && data.object === "message");
  if (looksIconic) return parseIconicWebhook(payload);
  if ("api_log_id" in payload || "message_status" in payload) return parseGeezCallback(payload);
  return parseAfroCallback(payload);
}
