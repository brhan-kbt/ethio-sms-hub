// ethio-sms-hub: one client for AfroMessage, GeezSMS and IconicSMS.

// Simple entry point: createSms()
export { createSms, Sms, normalizeProviderName, settingsFromEnv, fillVars, PROVIDER_NAMES } from "./sms";
export type {
  SmsOptions,
  SmsSettings,
  SmsOtpOptions,
  SendOptions,
  SendManyOptions,
  ProviderStatus,
  ProviderInput,
} from "./sms";

// Lower-level building blocks

export { createSmsClient, SmsClient, canFallback } from "./client";
export type { SmsClientOptions, SmsClientHooks, ProviderMap } from "./client";

export { afro, AfroProvider, AFRO_DEFAULT_BASE_URL } from "./providers/afro";
export type { AfroConfig } from "./providers/afro";
export { geez, GeezProvider, GEEZ_DEFAULT_BASE_URL, extractGeezToken } from "./providers/geez";
export type { GeezConfig } from "./providers/geez";
export { iconic, IconicProvider, ICONIC_DEFAULT_BASE_URL, ICONIC_MAX_SYNC_BULK } from "./providers/iconic";
export type {
  IconicConfig,
  IconicAsyncBulkOptions,
  IconicAsyncBulkResult,
  IconicBatch,
  IconicBatchContact,
  IconicBatchStatus,
  IconicListContactsOptions,
} from "./providers/iconic";
export type { SmsProvider } from "./providers/provider";

export { SmsError, isSmsError } from "./errors";
export type { SmsErrorCode } from "./errors";

export { normalizeEthiopianPhone, isValidEthiopianMobile } from "./phone";
export type { PhoneStyle } from "./phone";
export { countSegments, detectEncoding } from "./segments";
export type { SegmentInfo, SmsEncoding } from "./segments";
export type { TransportOptions } from "./transport";

export { OtpManager, OtpError } from "./otp/manager";
export type { OtpManagerOptions, OtpVerifyResult, OtpFailureReason, IssuedOtp } from "./otp/manager";
export { MemoryOtpStore } from "./otp/stores";
export type { OtpStore, OtpRecord } from "./otp/stores";

export { parseIconicWebhook, parseGeezCallback, parseAfroCallback, parseDeliveryReport } from "./webhooks/parsers";
export {
  normalizeDeliveryStatus,
  shouldReplaceStatus,
  isFinalStatus,
  verifyWebhookSecret,
} from "./webhooks/status";

export type * from "./types";
