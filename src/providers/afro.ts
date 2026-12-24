// ── AfroMessage ───────────────────────────────────────────────────────────────
// https://api.afromessage.com/api  ·  Authorization: Bearer <token>
// Envelope: { acknowledge: "success" | "error", response: { … } }
//
// Field names inside `response` are taken from AfroMessage SDKs and existing
// integrations; the official docs could not be read. The parser accepts the
// known variants and keeps the full body in `raw`.

import { SmsError, classifyErrorText, isUncertainStatus } from "../errors";
import { normalizeEthiopianPhone } from "../phone";
import { joinUrl, redactValue, renderTemplate, type HttpResponse, type TransportOptions } from "../transport";
import type {
  BulkMessage,
  BulkResult,
  ConfigSource,
  NativeOtpOptions,
  NativeOtpResult,
  NativeOtpVerifyResult,
  ProviderCapabilities,
  SendMessage,
  SendResult,
} from "../types";
import { BaseProvider, toRecipient, type BaseConfig, type SmsProvider } from "./provider";

export interface AfroConfig extends BaseConfig {
  /** API token from the AfroMessage dashboard. */
  apiKey: string;
  /** Identifier id ("from"). Uses the account default when empty. */
  identifierId?: string;
  /** Approved sender name ("sender"). */
  senderName?: string;
  /** Default https://api.afromessage.com/api */
  baseUrl?: string;
  /** Default callback URL for delivery status. */
  callbackUrl?: string;
}

export const AFRO_DEFAULT_BASE_URL = "https://api.afromessage.com/api";

const OTP_TYPE = { numeric: 0, alpha: 1, alphanumeric: 2 } as const;

export class AfroProvider extends BaseProvider<AfroConfig> implements SmsProvider {
  readonly name = "afro" as const;
  readonly capabilities: ProviderCapabilities = {
    bulk: true,
    asyncBulk: false,
    balance: false,
    nativeOtp: true,
    nativeOtpVerify: true,
    deliveryReports: true,
  };

  constructor(config: ConfigSource<AfroConfig>, options?: TransportOptions) {
    super(config, options);
  }

  async send(message: SendMessage): Promise<SendResult> {
    const cfg = await this.config();
    const to = normalizeEthiopianPhone(message.to, "e164");

    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(cfg.baseUrl ?? AFRO_DEFAULT_BASE_URL, "send"),
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        json: {
          from: cfg.identifierId || undefined,
          sender: message.sender ?? cfg.senderName ?? undefined,
          to,
          message: message.text,
          callback: message.callbackUrl ?? cfg.callbackUrl ?? undefined,
        },
      },
      [cfg.apiKey],
    );

    const body = this.parse(res);
    const response = (body.response ?? {}) as Record<string, any>;
    return {
      provider: "afro",
      messageId: str(response.message_id ?? response.messageId ?? response.id),
      to: to.slice(1),
      // Live: response.status is "Send is in progress...": accepted, not yet sent.
      status: "queued",
      raw: body,
    };
  }

  /**
   * POST /bulk_send. With [[fname]]/[[lname]] in the text, each recipient gets
   * its own rendered message; otherwise one message goes to all numbers.
   * AfroMessage needs at least two recipients, so one recipient uses /send.
   */
  async sendBulk(message: BulkMessage): Promise<BulkResult> {
    const recipients = message.recipients.map(toRecipient);
    if (recipients.length === 0) {
      throw new SmsError("validation_failed", "Bulk send needs at least one recipient.", { provider: "afro" });
    }
    const normalized = recipients.map((r) => ({ ...r, to: normalizeEthiopianPhone(r.to, "e164") }));

    if (normalized.length === 1) {
      const r = normalized[0]!;
      const sent = await this.send({
        to: r.to,
        text: renderTemplate(message.text, r),
        sender: message.sender,
        callbackUrl: message.callbackUrl,
      });
      return {
        provider: "afro",
        batchId: null,
        accepted: [{ index: 0, to: sent.to, messageId: sent.messageId }],
        rejected: [],
        raw: sent.raw,
      };
    }

    const cfg = await this.config();
    const personalized = /\[\[(fname|lname)\]\]/.test(message.text);
    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(cfg.baseUrl ?? AFRO_DEFAULT_BASE_URL, "bulk_send"),
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        json: {
          from: cfg.identifierId || undefined,
          sender: message.sender ?? cfg.senderName ?? undefined,
          campaign: message.campaign,
          createCallback: message.callbackUrl,
          statusCallback: message.callbackUrl ?? cfg.callbackUrl,
          ...(personalized
            ? { to: normalized.map((r) => ({ to: r.to, message: renderTemplate(message.text, r) })) }
            : { to: normalized.map((r) => r.to), message: message.text }),
        },
      },
      [cfg.apiKey],
    );

    const body = this.parse(res);
    const response = (body.response ?? {}) as Record<string, any>;
    return {
      provider: "afro",
      batchId: str(response.campaign_id ?? response.campaignId ?? response.id),
      // AfroMessage accepts the batch as a whole; per-number ids are not returned.
      accepted: normalized.map((r, index) => ({ index, to: r.to.slice(1), messageId: null })),
      rejected: [],
      raw: body,
    };
  }

  /** GET /challenge: AfroMessage generates the code, sends it and returns a verification id. */
  async sendNativeOtp(to: string, options: NativeOtpOptions = {}): Promise<NativeOtpResult> {
    const cfg = await this.config();
    const phone = normalizeEthiopianPhone(to, "e164");
    const res = await this.request(
      {
        method: "GET",
        url: joinUrl(cfg.baseUrl ?? AFRO_DEFAULT_BASE_URL, "challenge"),
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        query: {
          from: cfg.identifierId,
          sender: options.sender ?? cfg.senderName,
          to: phone,
          len: options.length ?? 6,
          t: OTP_TYPE[options.type ?? "numeric"],
          ttl: options.ttlSeconds ?? 300,
          pr: options.prefix,
          ps: options.postfix,
          sb: options.prefix ? 1 : undefined,
          sa: options.postfix ? 1 : undefined,
          callback: options.callbackUrl ?? cfg.callbackUrl,
        },
      },
      [cfg.apiKey],
    );

    const body = this.parse(res);
    const response = (body.response ?? {}) as Record<string, any>;
    const code = str(response.code);
    return {
      provider: "afro",
      verificationId: str(response.verificationId ?? response.verification_id ?? response.vc),
      messageId: str(response.message_id ?? response.messageId),
      code,
      raw: redactValue(body, [code], ["code"]),
    };
  }

  /** GET /verify. Returns { valid: false } when AfroMessage rejects the code. */
  async verifyNativeOtp(to: string, verificationId: string, code: string): Promise<NativeOtpVerifyResult> {
    const cfg = await this.config();
    const res = await this.request(
      {
        method: "GET",
        url: joinUrl(cfg.baseUrl ?? AFRO_DEFAULT_BASE_URL, "verify"),
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        query: { to: normalizeEthiopianPhone(to, "e164"), vc: verificationId, code },
      },
      [cfg.apiKey, code],
    );

    const body = res.json as Record<string, any> | undefined;
    if (res.ok && body?.acknowledge === "success") {
      return { valid: true, raw: redactValue(body, [code]) };
    }
    // A readable rejection of the code is a normal "invalid" answer, not an exception.
    if (body && body.acknowledge && res.status < 500 && res.status !== 401 && res.status !== 403) {
      return { valid: false, reason: errorText(body) ?? "Invalid or expired code", raw: redactValue(body, [code]) };
    }
    this.parse(res); // throws the right SmsError
    return { valid: false, raw: body };
  }

  /** Throw an SmsError unless the response is acknowledge=success. */
  private parse(res: HttpResponse): Record<string, any> {
    const body = res.json as Record<string, any> | undefined;
    if (res.ok && body && body.acknowledge === "success") return body;

    if (!body || typeof body !== "object") {
      throw new SmsError("invalid_response", `AfroMessage returned an unreadable response (HTTP ${res.status}).`, {
        provider: "afro",
        httpStatus: res.status,
        deliveryUncertain: isUncertainStatus(res.status),
        raw: res.text.slice(0, 500),
      });
    }
    const message = errorText(body) ?? `HTTP ${res.status}`;
    throw new SmsError(classifyErrorText(message, res.status), `AfroMessage: ${message}`, {
      provider: "afro",
      httpStatus: res.status,
      retryable: res.status === 429,
      deliveryUncertain: res.status >= 500,
      details: body.response,
      raw: body,
    });
  }
}

function errorText(body: Record<string, any>): string | null {
  const r = body.response ?? {};
  if (Array.isArray(r.errors) && r.errors.length) return r.errors.map(String).join(", ");
  if (typeof r.errors === "string") return r.errors;
  return r.message ?? r.error ?? body.message ?? body.error ?? null;
}

function str(value: unknown): string | null {
  return value === null || value === undefined || value === "" ? null : String(value);
}

export function afro(config: ConfigSource<AfroConfig>, options?: TransportOptions): AfroProvider {
  return new AfroProvider(config, options);
}
