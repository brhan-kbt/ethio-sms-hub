// ── IconicSMS ─────────────────────────────────────────────────────────────────
// https://api.iconicsms.et  ·  X-IconicSMS-Key (also token / X-API-Key / Bearer)
// Envelope: { success, data, meta: { request_id }, error: { code, message, details } }
// A 2xx send means "queued", not delivered.

import { randomUUID } from "node:crypto";
import { SmsError, classifyHttpStatus, isUncertainStatus, type SmsErrorCode } from "../errors";
import { normalizeEthiopianPhone } from "../phone";
import { joinUrl, redactValue, toNumber, type HttpResponse, type TransportOptions } from "../transport";
import type { Balance, BulkMessage, BulkResult, ConfigSource, NativeOtpResult, ProviderCapabilities, SendResult } from "../types";
import { GeezCompatibleProvider, idx, plainPhone, str, type GeezCompatibleConfig, type NormalizedBulkRecipient } from "./geez-compatible";
import { toRecipient, type SmsProvider } from "./provider";

export interface IconicConfig extends GeezCompatibleConfig {
  /** API key: iconicsms_live_sk_… or iconicsms_test_sk_… (test keys are never delivered). */
  apiKey: string;
  /** Approved sender name or its id. Empty = the organization's oldest approved sender. */
  senderId?: string;
  /** Default https://api.iconicsms.et */
  baseUrl?: string;
}

export const ICONIC_DEFAULT_BASE_URL = "https://api.iconicsms.et";
export const ICONIC_MAX_SYNC_BULK = 1000;

export type IconicBatchStatus = "accepted" | "queued" | "sending" | "paused" | "completed" | "cancelled" | "failed";

export interface IconicAsyncBulkOptions {
  /**
   * Idempotency-Key. Reuse the same key when retrying the same batch: IconicSMS
   * returns the original batch instead of creating a second one. Generated
   * when omitted (returned in the result so you can retry with it).
   */
  idempotencyKey?: string;
}

export interface IconicAsyncBulkResult {
  provider: "iconic";
  batchId: string;
  status: IconicBatchStatus;
  totalContacts: number | null;
  statusUrl: string | null;
  idempotencyKey: string;
  raw: unknown;
}

export interface IconicBatch {
  batchId: string;
  status: IconicBatchStatus;
  pauseReason: string | null;
  totalContacts: number | null;
  processedContacts: number | null;
  counts: Record<string, number>;
  messages: Record<string, number>;
  estimatedCost: number | null;
  currency: string | null;
  lastError: string | null;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  raw: unknown;
}

export interface IconicBatchContact {
  phone: string;
  status: string;
  messageId: string | null;
  messageStatus: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface IconicListContactsOptions {
  status?: "pending" | "queued" | "processing" | "sent" | "delivered" | "rejected" | "cancelled" | "failed";
  /** 1–1000, default 100. */
  limit?: number;
  offset?: number;
}

const ERROR_CODES: Record<string, SmsErrorCode> = {
  invalid_api_key: "invalid_credentials",
  insufficient_balance: "insufficient_balance",
  invalid_recipient: "invalid_recipient",
  no_valid_contacts: "invalid_recipient",
  invalid_sender: "invalid_sender",
  validation_failed: "validation_failed",
  idempotency_key_required: "validation_failed",
  batch_too_large: "validation_failed",
  payload_too_large: "validation_failed",
  idempotency_conflict: "conflict",
  rate_limited: "rate_limited",
};

export class IconicProvider extends GeezCompatibleProvider<IconicConfig> implements SmsProvider {
  readonly name = "iconic" as const;
  readonly capabilities: ProviderCapabilities = {
    bulk: true,
    asyncBulk: true,
    balance: true,
    nativeOtp: true,
    nativeOtpVerify: false,
    deliveryReports: true,
  };
  protected readonly defaultBaseUrl = ICONIC_DEFAULT_BASE_URL;
  protected readonly keyHeader = "X-IconicSMS-Key";
  protected readonly phoneStyle = "e164" as const;
  protected readonly maxBulk = ICONIC_MAX_SYNC_BULK;
  protected readonly balanceTokenInQuery = false;

  constructor(config: ConfigSource<IconicConfig>, options?: TransportOptions) {
    super(config, options);
  }

  /** True when the configured key is a sandbox key (messages are never delivered). */
  async isTestKey(): Promise<boolean> {
    try {
      const cfg = await this.config();
      return cfg.apiKey.startsWith("iconicsms_test_");
    } catch {
      return false;
    }
  }

  // ── Async bulk (up to 10 000 contacts by default) ──────────────────────────

  async sendBulkAsync(message: BulkMessage, options: IconicAsyncBulkOptions = {}): Promise<IconicAsyncBulkResult> {
    const cfg = await this.config();
    const recipients = message.recipients.map(toRecipient);
    if (recipients.length === 0) {
      throw new SmsError("validation_failed", "Bulk send needs at least one recipient.", { provider: "iconic" });
    }
    const idempotencyKey = options.idempotencyKey ?? randomUUID();
    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(this.base(cfg), "/api/v1/sms/send/bulk/async"),
        headers: { [this.keyHeader]: cfg.apiKey, "Idempotency-Key": idempotencyKey },
        json: {
          contacts: recipients.map((r) => {
            const c: Record<string, string> = { phone_number: normalizeEthiopianPhone(r.to, "e164") };
            if (r.firstName) c.fname = r.firstName;
            if (r.lastName) c.lname = r.lastName;
            return c;
          }),
          msg: message.text,
          sender_id: message.sender ?? cfg.senderId ?? undefined,
          notify_url: message.callbackUrl ?? undefined,
        },
      },
      [cfg.apiKey],
    );
    const body = this.ok(res);
    const data = body.data ?? {};
    return {
      provider: "iconic",
      batchId: String(data.batch_id),
      status: data.status ?? "accepted",
      totalContacts: toNumber(data.total_contacts),
      statusUrl: str(data.status_url),
      idempotencyKey,
      raw: body,
    };
  }

  async getBulkBatch(batchId: string): Promise<IconicBatch> {
    const body = await this.batchCall("GET", batchId, "");
    const d = body.data ?? {};
    return {
      batchId: String(d.batch_id ?? batchId),
      status: d.status,
      pauseReason: str(d.pause_reason),
      totalContacts: toNumber(d.total_contacts),
      processedContacts: toNumber(d.processed_contacts),
      counts: pickNumbers(d, [
        "pending_contacts",
        "accepted_contacts",
        "rejected_contacts",
        "duplicate_contacts",
        "cancelled_contacts",
        "failed_contacts",
      ]),
      messages: pickNumbers(d.messages ?? {}, ["queued", "processing", "sent", "delivered", "undelivered", "failed"]),
      estimatedCost: toNumber(d.estimated_cost),
      currency: str(d.currency),
      lastError: str(d.last_error),
      createdAt: str(d.created_at),
      startedAt: str(d.started_at),
      completedAt: str(d.completed_at),
      raw: body,
    };
  }

  async listBulkContacts(
    batchId: string,
    options: IconicListContactsOptions = {},
  ): Promise<{ contacts: IconicBatchContact[]; total: number | null; limit: number | null; offset: number | null; raw: unknown }> {
    const body = await this.batchCall("GET", batchId, "/contacts", {
      status: options.status,
      limit: options.limit,
      offset: options.offset,
    });
    const d = body.data ?? body;
    return {
      contacts: (d.contacts ?? []).map((c: any) => ({
        phone: plainPhone(c.phone_number),
        status: String(c.status ?? ""),
        messageId: str(c.message_id),
        messageStatus: str(c.message_status),
        errorCode: str(c.error_code),
        errorMessage: str(c.error_message),
      })),
      total: toNumber(d.total),
      limit: toNumber(d.limit),
      offset: toNumber(d.offset),
      raw: body,
    };
  }

  /** Stop feeding new contacts; already queued messages still send. */
  async pauseBulk(batchId: string): Promise<{ batchId: string; status: IconicBatchStatus; raw: unknown }> {
    return this.batchAction(batchId, "pause");
  }

  async resumeBulk(batchId: string): Promise<{ batchId: string; status: IconicBatchStatus; raw: unknown }> {
    return this.batchAction(batchId, "resume");
  }

  /** Cancel unsent contacts. Messages already sent stay charged. */
  async cancelBulk(batchId: string): Promise<{ batchId: string; status: IconicBatchStatus; raw: unknown }> {
    return this.batchAction(batchId, "cancel");
  }

  private async batchAction(batchId: string, action: "pause" | "resume" | "cancel") {
    const body = await this.batchCall("POST", batchId, `/${action}`);
    const d = body.data ?? {};
    return { batchId: String(d.batch_id ?? batchId), status: d.status as IconicBatchStatus, raw: body };
  }

  private async batchCall(
    method: "GET" | "POST",
    batchId: string,
    suffix: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<Record<string, any>> {
    const cfg = await this.config();
    const res = await this.request(
      {
        method,
        url: joinUrl(this.base(cfg), `/api/v1/sms/send/bulk/${encodeURIComponent(batchId)}${suffix}`),
        headers: { [this.keyHeader]: cfg.apiKey },
        query,
        json: method === "POST" ? {} : undefined,
      },
      [cfg.apiKey],
    );
    return this.ok(res);
  }

  // ── Response parsing ───────────────────────────────────────────────────────

  protected parseSend(res: HttpResponse, to: string): SendResult {
    const body = this.ok(res);
    const m = body.data?.message ?? {};
    return {
      provider: "iconic",
      messageId: str(m.id),
      to,
      status: "queued",
      segments: toNumber(m.segment_count) ?? undefined,
      cost: toNumber(m.estimated_cost) ?? undefined,
      raw: body,
    };
  }

  protected parseBulk(res: HttpResponse, recipients: NormalizedBulkRecipient[]): BulkResult {
    const body = this.ok(res);
    const d = body.data ?? {};
    return {
      provider: "iconic",
      batchId: str(d.batch_id),
      accepted: (d.messages ?? []).map((m: any, i: number) => {
        const index = idx(m.index, i);
        return {
          index,
          to: plainPhone(m.phone_number ?? m.to ?? recipients[index]?.to),
          messageId: str(m.message_id ?? m.id),
        };
      }),
      rejected: (d.rejected ?? []).map((r: any, i: number) => {
        const index = idx(r.index, i);
        return {
          index,
          to: plainPhone(r.phone_number ?? recipients[index]?.to),
          code: String(r.error_code ?? "rejected"),
          reason: String(r.message ?? "Rejected"),
        };
      }),
      cost: toNumber(d.estimated_cost) ?? undefined,
      currency: str(d.currency) ?? undefined,
      raw: body,
    };
  }

  protected parseBalance(res: HttpResponse): Balance {
    const body = this.ok(res);
    const d = body.data ?? {};
    return {
      provider: "iconic",
      available: toNumber(d.available_balance),
      reserved: toNumber(d.reserved_balance),
      currency: String(d.currency ?? "ETB"),
      raw: body,
    };
  }

  protected parseOtp(res: HttpResponse): NativeOtpResult {
    const body = this.ok(res);
    const code = str(body.data?.code);
    return {
      provider: "iconic",
      verificationId: null,
      messageId: str(body.data?.message?.id),
      code,
      raw: redactValue(body, [code], ["code"]),
    };
  }

  /** Throw unless 2xx with success === true. */
  private ok(res: HttpResponse): Record<string, any> {
    const body = res.json as Record<string, any> | undefined;
    if (res.ok && body && body.success === true) return body;

    if (!body || typeof body !== "object") {
      throw new SmsError("invalid_response", `IconicSMS returned an unreadable response (HTTP ${res.status}).`, {
        provider: "iconic",
        httpStatus: res.status,
        deliveryUncertain: isUncertainStatus(res.status),
        raw: res.text.slice(0, 500),
      });
    }
    const err = body.error;
    const providerCode: string | undefined = typeof err === "object" && err ? err.code : undefined;
    const message =
      (typeof err === "object" && err ? err.message ?? err.code : typeof err === "string" ? err : undefined) ??
      body.message ??
      `HTTP ${res.status}`;
    const code: SmsErrorCode = (providerCode && ERROR_CODES[providerCode]) || classifyHttpStatus(res.status);
    throw new SmsError(code, `IconicSMS: ${message}`, {
      provider: "iconic",
      httpStatus: res.status,
      retryable: res.status === 429,
      deliveryUncertain: res.status >= 500,
      requestId: body.meta?.request_id,
      details: typeof err === "object" && err ? { code: providerCode, ...(err.details ?? {}) } : undefined,
      raw: body,
    });
  }
}

function pickNumbers(source: Record<string, any>, keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) {
    const n = toNumber(source?.[k]);
    if (n !== null) out[k] = n;
  }
  return out;
}

export function iconic(config: ConfigSource<IconicConfig>, options?: TransportOptions): IconicProvider {
  return new IconicProvider(config, options);
}
