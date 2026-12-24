// Shared request building for GeezSMS and IconicSMS. Both expose:
//   POST /api/v1/sms/send        form: token, phone, msg, shortcode_id, callback
//   POST /api/v1/sms/otp         form: token, phone, shortcode_id[, msg]
//   POST /api/v1/sms/send/bulk   JSON: token, contacts[{fname,lname,phone_number}], msg, sender_id, notify_url
//   GET  /api/v1/balance         header X-<Provider>-Key
// They differ in response format, which subclasses parse.

import { SmsError } from "../errors";
import { normalizeEthiopianPhone, type PhoneStyle } from "../phone";
import { joinUrl, type HttpResponse, type TransportOptions } from "../transport";
import type {
  Balance,
  BulkMessage,
  BulkRecipient,
  BulkResult,
  ConfigSource,
  NativeOtpOptions,
  NativeOtpResult,
  SendMessage,
  SendResult,
} from "../types";
import { BaseProvider, toRecipient, type BaseConfig } from "./provider";

export interface GeezCompatibleConfig extends BaseConfig {
  apiKey: string;
  /** Approved sender name or its id (shortcode_id / sender_id). */
  senderId?: string;
  baseUrl?: string;
}

export interface NormalizedBulkRecipient extends BulkRecipient {
  /** Phone in the provider's format. */
  to: string;
}

export abstract class GeezCompatibleProvider<C extends GeezCompatibleConfig> extends BaseProvider<C> {
  protected abstract readonly defaultBaseUrl: string;
  /** Header that carries the API key, e.g. "X-IconicSMS-Key". */
  protected abstract readonly keyHeader: string;
  protected abstract readonly phoneStyle: PhoneStyle;
  /** Largest sync bulk request, or undefined when not documented. */
  protected abstract readonly maxBulk: number | undefined;
  /** Also pass the token as a query parameter on GET /balance. */
  protected abstract readonly balanceTokenInQuery: boolean;

  constructor(config: ConfigSource<C>, options?: TransportOptions) {
    super(config, options);
  }

  protected base(cfg: C): string {
    return (cfg.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
  }

  async send(message: SendMessage): Promise<SendResult> {
    const cfg = await this.config();
    const phone = normalizeEthiopianPhone(message.to, this.phoneStyle);
    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(this.base(cfg), "/api/v1/sms/send"),
        headers: { [this.keyHeader]: cfg.apiKey },
        form: {
          token: cfg.apiKey,
          phone,
          msg: message.text,
          shortcode_id: message.sender ?? cfg.senderId,
          callback: message.callbackUrl,
        },
      },
      [cfg.apiKey],
    );
    return this.parseSend(res, normalizeEthiopianPhone(message.to));
  }

  async sendBulk(message: BulkMessage): Promise<BulkResult> {
    const cfg = await this.config();
    const recipients: NormalizedBulkRecipient[] = message.recipients.map(toRecipient).map((r) => ({
      ...r,
      to: normalizeEthiopianPhone(r.to, this.phoneStyle),
    }));
    if (recipients.length === 0) {
      throw new SmsError("validation_failed", "Bulk send needs at least one recipient.", { provider: this.name });
    }
    if (this.maxBulk !== undefined && recipients.length > this.maxBulk) {
      throw new SmsError(
        "validation_failed",
        `${this.name} accepts at most ${this.maxBulk} recipients per bulk request (got ${recipients.length}).`,
        { provider: this.name, details: { max: this.maxBulk, total: recipients.length } },
      );
    }
    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(this.base(cfg), "/api/v1/sms/send/bulk"),
        headers: { [this.keyHeader]: cfg.apiKey },
        json: {
          token: cfg.apiKey,
          contacts: recipients.map((r) => contact(r)),
          msg: message.text,
          sender_id: message.sender ?? cfg.senderId ?? undefined,
          notify_url: message.callbackUrl ?? undefined,
        },
      },
      [cfg.apiKey],
    );
    return this.parseBulk(res, recipients);
  }

  async getBalance(): Promise<Balance> {
    const cfg = await this.config();
    const res = await this.request(
      {
        method: "GET",
        url: joinUrl(this.base(cfg), "/api/v1/balance"),
        headers: { [this.keyHeader]: cfg.apiKey },
        query: this.balanceTokenInQuery ? { token: cfg.apiKey } : undefined,
      },
      [cfg.apiKey],
    );
    return this.parseBalance(res);
  }

  async sendNativeOtp(to: string, options: NativeOtpOptions = {}): Promise<NativeOtpResult> {
    const cfg = await this.config();
    const res = await this.request(
      {
        method: "POST",
        url: joinUrl(this.base(cfg), "/api/v1/sms/otp"),
        headers: { [this.keyHeader]: cfg.apiKey },
        form: {
          token: cfg.apiKey,
          phone: normalizeEthiopianPhone(to, this.phoneStyle),
          shortcode_id: options.sender ?? cfg.senderId,
          msg: options.template,
        },
      },
      [cfg.apiKey],
    );
    return this.parseOtp(res);
  }

  protected abstract parseSend(res: HttpResponse, to: string): SendResult;
  protected abstract parseBulk(res: HttpResponse, recipients: NormalizedBulkRecipient[]): BulkResult;
  protected abstract parseBalance(res: HttpResponse): Balance;
  protected abstract parseOtp(res: HttpResponse): NativeOtpResult;
}

function contact(r: NormalizedBulkRecipient): Record<string, string> {
  const c: Record<string, string> = { phone_number: r.to };
  if (r.firstName) c.fname = r.firstName;
  if (r.lastName) c.lname = r.lastName;
  return c;
}

export function str(value: unknown): string | null {
  return value === null || value === undefined || value === "" ? null : String(value);
}

/** Digits-only international form of a provider phone, e.g. "+2519…" → "2519…". */
export function plainPhone(phone: unknown): string {
  return String(phone ?? "").replace(/\D/g, "");
}

/** A provider-supplied row index, or the array position when it is missing/invalid. */
export function idx(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}
