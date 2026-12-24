import type { ProviderName } from "./types";

export type SmsErrorCode =
  /** Required config (API key, …) is missing. */
  | "not_configured"
  /** API key rejected. */
  | "invalid_credentials"
  /** Wallet / credit too low. */
  | "insufficient_balance"
  /** Phone number invalid or not deliverable. */
  | "invalid_recipient"
  /** Sender name / short code not approved or unknown. */
  | "invalid_sender"
  /** Message too long for the provider. */
  | "message_too_long"
  /** Request rejected for another validation reason. */
  | "validation_failed"
  /** Idempotency key reused with a different body, or invalid state change. */
  | "conflict"
  /** Too many requests. */
  | "rate_limited"
  /** The provider could not be reached (connection never opened). */
  | "network"
  /** No response in time. */
  | "timeout"
  /** The provider answered with something that could not be understood. */
  | "invalid_response"
  /** Any other provider-side failure. */
  | "provider_error"
  /** The provider does not support this operation. */
  | "unsupported";

export interface SmsErrorOptions {
  provider?: ProviderName;
  httpStatus?: number;
  /** Safe to retry the same request with the same provider. */
  retryable?: boolean;
  /**
   * The provider may have accepted the message even though this call failed
   * (timeout after connecting, 5xx, unreadable 2xx). Do not resend through
   * another provider, or the recipient may get it twice.
   */
  deliveryUncertain?: boolean;
  requestId?: string;
  details?: unknown;
  raw?: unknown;
  cause?: unknown;
}

export class SmsError extends Error {
  readonly code: SmsErrorCode;
  readonly provider?: ProviderName;
  readonly httpStatus?: number;
  readonly retryable: boolean;
  readonly deliveryUncertain: boolean;
  readonly requestId?: string;
  readonly details?: unknown;
  readonly raw?: unknown;

  constructor(code: SmsErrorCode, message: string, options: SmsErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SmsError";
    this.code = code;
    this.provider = options.provider;
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable ?? false;
    this.deliveryUncertain = options.deliveryUncertain ?? false;
    this.requestId = options.requestId;
    this.details = options.details;
    this.raw = options.raw;
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      provider: this.provider,
      httpStatus: this.httpStatus,
      retryable: this.retryable,
      deliveryUncertain: this.deliveryUncertain,
      requestId: this.requestId,
      details: this.details,
    };
  }
}

export function isSmsError(value: unknown): value is SmsError {
  return value instanceof SmsError;
}

/**
 * Best-effort classification of a provider error message, for providers that
 * do not return machine-readable error codes (AfroMessage, GeezSMS).
 */
export function classifyErrorText(text: string, httpStatus?: number): SmsErrorCode {
  const t = text.toLowerCase();
  if (/balance|insufficient|credit|refill|top.?up|wallet/.test(t)) return "insufficient_balance";
  if (/token|unauthori[sz]ed|api.?key|forbidden|authenticat/.test(t)) return "invalid_credentials";
  if (/sender|short.?code|identifier/.test(t)) return "invalid_sender";
  if (/phone|recipient|number|mobile|msisdn/.test(t)) return "invalid_recipient";
  if (/too long|length|max(imum)? .*char/.test(t)) return "message_too_long";
  if (/rate|too many/.test(t)) return "rate_limited";
  return classifyHttpStatus(httpStatus);
}

export function classifyHttpStatus(httpStatus?: number): SmsErrorCode {
  switch (httpStatus) {
    case 401:
    case 403:
      return "invalid_credentials";
    case 402:
      return "insufficient_balance";
    case 409:
      return "conflict";
    case 413:
    case 422:
    case 400:
      return "validation_failed";
    case 429:
      return "rate_limited";
    default:
      return "provider_error";
  }
}

/**
 * 5xx answers and unreadable 2xx answers may hide an accepted message.
 * 4xx answers mean the provider refused it.
 */
export function isUncertainStatus(httpStatus: number): boolean {
  return httpStatus >= 500 || (httpStatus >= 200 && httpStatus < 300);
}
