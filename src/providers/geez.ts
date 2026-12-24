// ── GeezSMS ───────────────────────────────────────────────────────────────────
// https://api.geezsms.com  ·  token in the request (balance: X-GeezSMS-Key)
// GeezSMS does not document its response bodies. Success is `error === false`
// (as used in production integrations); ids come from `api_log_id`. Other
// fields are read defensively and the full body is kept in `raw`.

import { SmsError, classifyErrorText, isUncertainStatus } from "../errors";
import { redactValue, toNumber, type HttpResponse, type TransportOptions } from "../transport";
import type { Balance, BulkResult, ConfigSource, NativeOtpResult, ProviderCapabilities, SendResult } from "../types";
import { GeezCompatibleProvider, idx, plainPhone, str, type GeezCompatibleConfig, type NormalizedBulkRecipient } from "./geez-compatible";
import type { SmsProvider } from "./provider";

export interface GeezConfig extends GeezCompatibleConfig {
  /**
   * API token. A full dashboard URL containing `?token=…` is also accepted
   * and the token is extracted from it.
   */
  apiKey: string;
  /** Short code id (shortcode_id). */
  senderId?: string;
  /** Default https://api.geezsms.com */
  baseUrl?: string;
}

export const GEEZ_DEFAULT_BASE_URL = "https://api.geezsms.com";

/** Accept a bare token or a dashboard URL with ?token=… */
export function extractGeezToken(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const token = new URL(trimmed).searchParams.get("token");
      if (token) return token.trim();
    } catch {
      /* not a URL */
    }
  }
  return trimmed;
}

export class GeezProvider extends GeezCompatibleProvider<GeezConfig> implements SmsProvider {
  readonly name = "geez" as const;
  readonly capabilities: ProviderCapabilities = {
    bulk: true,
    asyncBulk: false,
    balance: true,
    nativeOtp: true,
    nativeOtpVerify: false,
    deliveryReports: true,
  };
  protected readonly defaultBaseUrl = GEEZ_DEFAULT_BASE_URL;
  protected readonly keyHeader = "X-GeezSMS-Key";
  protected readonly phoneStyle = "international" as const;
  protected readonly maxBulk = undefined;
  protected readonly balanceTokenInQuery = true;

  constructor(config: ConfigSource<GeezConfig>, options?: TransportOptions) {
    super(config, options);
  }

  protected override async config() {
    const cfg = await super.config();
    return { ...cfg, apiKey: extractGeezToken(cfg.apiKey) };
  }

  protected parseSend(res: HttpResponse, to: string): SendResult {
    const body = this.ok(res);
    // Live: { error:false, msg, sms_units:1, cost_etb:0.2875, contact_count:1, data:{ msg, date, api_log_id } }
    return {
      provider: "geez",
      messageId: str(body.api_log_id ?? body.data?.api_log_id ?? body.data?.id),
      to,
      status: "sent",
      segments: toNumber(body.sms_units) ?? undefined,
      cost: toNumber(body.cost_etb) ?? undefined,
      currency: body.cost_etb != null ? "ETB" : undefined,
      raw: body,
    };
  }

  protected parseBulk(res: HttpResponse, recipients: NormalizedBulkRecipient[]): BulkResult {
    const body = this.ok(res);
    const data = body.data ?? {};
    // If GeezSMS returns per-contact results, use them; otherwise the batch was accepted as a whole.
    if (Array.isArray(data.messages) || Array.isArray(data.rejected)) {
      return {
        provider: "geez",
        batchId: str(data.batch_id ?? body.api_log_id),
        accepted: (data.messages ?? []).map((m: any, i: number) => {
          const index = idx(m.index, i);
          return {
            index,
            to: plainPhone(m.phone_number ?? m.to ?? recipients[index]?.to),
            messageId: str(m.message_id ?? m.id),
          };
        }),
        rejected: (data.rejected ?? []).map((r: any, i: number) => {
          const index = idx(r.index, i);
          return {
            index,
            to: plainPhone(r.phone_number ?? recipients[index]?.to),
            code: String(r.error_code ?? "rejected"),
            reason: String(r.message ?? "Rejected"),
          };
        }),
        raw: body,
      };
    }
    return {
      provider: "geez",
      batchId: str(body.api_log_id ?? data.id),
      accepted: recipients.map((r, index) => ({ index, to: plainPhone(r.to), messageId: null })),
      rejected: [],
      raw: body,
    };
  }

  protected parseBalance(res: HttpResponse): Balance {
    const body = this.ok(res);
    // Live: { error:false, msg:"Sufficient balance", data:{ billing_id, total_amount:"23053.1875 ETB", total_sms:80185, … } }
    const data = body.data ?? body;
    const amount = parseAmount(data.total_amount ?? data.available_balance ?? data.balance ?? data.credit ?? data.amount);
    return {
      provider: "geez",
      available: amount.value,
      reserved: toNumber(data.reserved_balance),
      currency: String(data.currency ?? amount.currency ?? "ETB"),
      smsUnits: toNumber(data.total_sms),
      raw: body,
    };
  }

  protected parseOtp(res: HttpResponse): NativeOtpResult {
    const body = this.ok(res);
    const code = str(body.code ?? body.data?.code);
    return {
      provider: "geez",
      verificationId: null,
      messageId: str(body.api_log_id ?? body.data?.api_log_id ?? body.data?.id),
      code,
      raw: redactValue(body, [code], ["code"]),
    };
  }

  /** Throw unless `error` is false. */
  private ok(res: HttpResponse): Record<string, any> {
    const body = res.json as Record<string, any> | undefined;
    const errorFlag = body?.error;
    const success =
      res.ok &&
      body &&
      typeof body === "object" &&
      (errorFlag === false || errorFlag === "false" || errorFlag === 0 || (errorFlag === undefined && body.success === true));
    if (success) return body;

    if (!body || typeof body !== "object") {
      throw new SmsError("invalid_response", `GeezSMS returned an unreadable response (HTTP ${res.status}).`, {
        provider: "geez",
        httpStatus: res.status,
        deliveryUncertain: isUncertainStatus(res.status),
        raw: res.text.slice(0, 500),
      });
    }
    const message = String(body.msg ?? body.message ?? (typeof errorFlag === "string" ? errorFlag : "") ?? "") || `HTTP ${res.status}`;
    throw new SmsError(classifyErrorText(message, res.status), `GeezSMS: ${message}`, {
      provider: "geez",
      httpStatus: res.status,
      retryable: res.status === 429,
      deliveryUncertain: res.status >= 500,
      raw: body,
    });
  }
}

/** "23053.1875 ETB" → { value: 23053.1875, currency: "ETB" }; plain numbers pass through. */
function parseAmount(value: unknown): { value: number | null; currency: string | null } {
  if (typeof value === "number") return { value: Number.isFinite(value) ? value : null, currency: null };
  const m = String(value ?? "").trim().match(/^(-?[\d,]*\.?\d+)\s*([A-Za-z]{3})?$/);
  if (!m) return { value: null, currency: null };
  return { value: toNumber(m[1]!.replace(/,/g, "")), currency: m[2]?.toUpperCase() ?? null };
}

export function geez(config: ConfigSource<GeezConfig>, options?: TransportOptions): GeezProvider {
  return new GeezProvider(config, options);
}
