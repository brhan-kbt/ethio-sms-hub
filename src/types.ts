// ── Shared types ──────────────────────────────────────────────────────────────

export type ProviderName = "afro" | "geez" | "iconic";

export type MaybePromise<T> = T | Promise<T>;

/**
 * Provider config: a plain object, or a function that returns it. The function
 * form is called on every request, so settings stored in a database can change
 * without restarting the app.
 */
export type ConfigSource<T> = T | (() => MaybePromise<T>);

/** What a provider supports. Check this instead of branching on provider names. */
export interface ProviderCapabilities {
  /** One request for many recipients. */
  bulk: boolean;
  /** Queued bulk with batch status, pause/resume/cancel (IconicSMS). */
  asyncBulk: boolean;
  /** Wallet / account balance lookup. */
  balance: boolean;
  /** The provider can generate a code and send it. */
  nativeOtp: boolean;
  /** The provider can also verify the code it generated (AfroMessage). */
  nativeOtpVerify: boolean;
  /** Delivery status is pushed to a webhook / callback URL. */
  deliveryReports: boolean;
}

// ── Sending ──────────────────────────────────────────────────────────────────

export interface SendMessage {
  /** Ethiopian mobile number: 09…, 07…, 9…, 2519…, +2519… */
  to: string;
  /** Message body. Unicode (Amharic) is supported. */
  text: string;
  /** Override the configured sender name / short code for this message. */
  sender?: string;
  /** Per-message callback URL, where the provider supports it. */
  callbackUrl?: string;
}

export interface SendResult {
  provider: ProviderName;
  /** Provider's message id, when the provider returns one. */
  messageId: string | null;
  /** Normalized recipient, international form without "+": 2519XXXXXXXX. */
  to: string;
  /**
   * "queued": accepted, delivery happens later (IconicSMS).
   * "sent": the provider reports the message as sent.
   * Neither means delivered; use delivery reports for that.
   */
  status: "queued" | "sent";
  segments?: number;
  cost?: number;
  currency?: string;
  /** Provider response body (secrets redacted). */
  raw: unknown;
}

export interface BulkRecipient {
  to: string;
  /** Replaces [[fname]] in the text. */
  firstName?: string;
  /** Replaces [[lname]] in the text. */
  lastName?: string;
}

export interface BulkMessage {
  recipients: Array<string | BulkRecipient>;
  /** Text for everyone. [[fname]] and [[lname]] are replaced per recipient. */
  text: string;
  sender?: string;
  /** Notification URL for the batch, where supported. */
  callbackUrl?: string;
  /** Campaign name (AfroMessage). */
  campaign?: string;
}

export interface BulkAccepted {
  index: number;
  to: string;
  messageId: string | null;
}

export interface BulkRejected {
  index: number;
  to: string;
  code: string;
  reason: string;
}

export interface BulkResult {
  provider: ProviderName;
  /** Provider batch / campaign id, when returned. */
  batchId: string | null;
  accepted: BulkAccepted[];
  rejected: BulkRejected[];
  cost?: number;
  currency?: string;
  raw: unknown;
}

export interface Balance {
  provider: ProviderName;
  available: number | null;
  reserved: number | null;
  currency: string;
  /** Remaining SMS units, when the provider reports them (GeezSMS). */
  smsUnits?: number | null;
  raw: unknown;
}

// ── Provider-generated OTP ───────────────────────────────────────────────────

export interface NativeOtpOptions {
  sender?: string;
  /** Code length (AfroMessage). IconicSMS always uses 6 digits. */
  length?: number;
  /** Code lifetime in seconds (AfroMessage). */
  ttlSeconds?: number;
  /** Code alphabet (AfroMessage). */
  type?: "numeric" | "alpha" | "alphanumeric";
  /** Text before the code (AfroMessage "pr"). */
  prefix?: string;
  /** Text after the code (AfroMessage "ps"). */
  postfix?: string;
  /**
   * Full message with a [[code]] placeholder (IconicSMS "msg").
   * Without it the provider's default text is used.
   */
  template?: string;
  callbackUrl?: string;
}

export interface NativeOtpResult {
  provider: ProviderName;
  /** Id to verify with (AfroMessage). */
  verificationId: string | null;
  messageId: string | null;
  /**
   * The generated code, when the provider returns it (IconicSMS, AfroMessage).
   * Store it hashed; never send it back to a browser or log it.
   */
  code: string | null;
  /** Provider response with the code removed. */
  raw: unknown;
}

export interface NativeOtpVerifyResult {
  valid: boolean;
  reason?: string;
  raw: unknown;
}

// ── Delivery reports ─────────────────────────────────────────────────────────

export type DeliveryStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "undelivered"
  | "failed"
  | "expired"
  | "unknown";

export interface DeliveryReport {
  provider: ProviderName;
  messageId: string;
  status: DeliveryStatus;
  /** Provider's raw status text, e.g. "DELIVRD". */
  providerStatus: string | null;
  to: string | null;
  occurredAt: Date | null;
  errorReason: string | null;
  raw: unknown;
}

// ── HTTP hook ────────────────────────────────────────────────────────────────

export interface HttpEvent {
  provider: ProviderName;
  method: string;
  /** URL with secrets redacted. */
  url: string;
  status: number | null;
  durationMs: number;
  attempt: number;
  error?: string;
}
