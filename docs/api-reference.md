---
title: API Reference
nav_order: 10
layout: default
---

```ts
import {
  createSms, Sms,                                   // main API
  isSmsError, SmsError, OtpError,                   // errors
  normalizeEthiopianPhone, isValidEthiopianMobile,  // phone helpers
  countSegments, detectEncoding,                    // length helpers
  verifyWebhookSecret, shouldReplaceStatus, isFinalStatus, parseDeliveryReport,
  MemoryOtpStore, OtpManager,
  normalizeProviderName, settingsFromEnv, fillVars, PROVIDER_NAMES,
  afro, geez, iconic, createSmsClient, canFallback, // lower-level API
} from "ethio-sms-hub";
```

All types are exported too (`SmsOptions`, `SendResult`, `BulkResult`, `Balance`, `DeliveryReport`, `OtpStore`, …).

---

## `createSms(options?): Sms`

Creates a client. All options are optional. See [Configuration](configuration.html#all-options).

```ts
interface SmsOptions {
  provider?: ProviderInput | (() => MaybePromise<ProviderInput | null | undefined>);
  apiKey?: string;
  sender?: string;
  afro?: Partial<AfroConfig> | (() => MaybePromise<Partial<AfroConfig>>) | false;
  geez?: Partial<GeezConfig> | (() => MaybePromise<Partial<GeezConfig>>) | false;
  iconic?: Partial<IconicConfig> | (() => MaybePromise<Partial<IconicConfig>>) | false;
  fallback?: ProviderInput[];
  config?: () => MaybePromise<SmsSettings | null | undefined>;
  cacheMs?: number;                                   // default 0
  env?: boolean | Record<string, string | undefined>; // default true
  http?: TransportOptions;
  otp?: SmsOtpOptions;
  hooks?: SmsClientHooks;
}

interface SmsSettings {          // what config() returns
  provider?: ProviderInput | null;
  fallback?: ProviderInput[] | string | null;
  sender?: string | null;
  afro?: Partial<AfroConfig> | null;
  geez?: Partial<GeezConfig> | null;
  iconic?: Partial<IconicConfig> | null;
}

type ProviderInput = "afro" | "geez" | "iconic" | string; // aliases accepted
```

---

## `Sms` methods

### `send(to, text, options?)` / `send(message)` → `Promise<SendResult>`

```ts
interface SendOptions {
  sender?: string;
  callbackUrl?: string;
  vars?: Record<string, string | number>;  // {placeholders}
  provider?: ProviderInput;                 // this message only, no fallback
}

interface SendResult {
  provider: ProviderName;
  messageId: string | null;
  to: string;                               // 2519XXXXXXXX
  status: "queued" | "sent";
  segments?: number;
  cost?: number;
  currency?: string;
  raw: unknown;
}
```

### `sendMany(recipients, text, options?)` / `sendMany(message)` → `Promise<BulkResult>`

```ts
type Recipient = string | { to: string; firstName?: string; lastName?: string };

interface SendManyOptions { sender?: string; callbackUrl?: string; campaign?: string; provider?: ProviderInput }

interface BulkResult {
  provider: ProviderName;
  batchId: string | null;
  accepted: { index: number; to: string; messageId: string | null }[];
  rejected: { index: number; to: string; code: string; reason: string }[];
  cost?: number;
  currency?: string;
  raw: unknown;
}
```

### `balance(provider?)` → `Promise<Balance>`

```ts
interface Balance {
  provider: ProviderName;
  available: number | null;
  reserved: number | null;
  currency: string;
  smsUnits?: number | null;  // GeezSMS
  raw: unknown;
}
```

Throws `unsupported` for AfroMessage.

### `otp.send(phone, purpose = "default")` → `Promise<IssuedOtp>`

```ts
interface IssuedOtp { id: string; phone: string; purpose: string; expiresAt: Date }
```

### `otp.verify(phone, code, purpose = "default")` → `Promise<OtpVerifyResult>`

```ts
type OtpVerifyResult =
  | { valid: true; record: OtpRecord }
  | { valid: false; reason: "not_found" | "expired" | "used" | "too_many_attempts" | "invalid_code"; attemptsLeft?: number };
```

### `otp.generate(phone, purpose = "default")` → `Promise<IssuedOtp & { code: string }>`

Creates and stores a code without sending it.

### `use(provider | null)` → `this`

Forces a provider for this process. `null` removes the override.

### `active()` → `Promise<ProviderName>`

The provider the next send will use. Throws `not_configured` if there is none.

### `provider(name)` → `AfroProvider | GeezProvider | IconicProvider`

The provider object for provider-only features. See [Providers](providers.html).

### `status({ balance? })` → `Promise<ProviderStatus[]>`

```ts
interface ProviderStatus {
  provider: ProviderName;
  configured: boolean;
  active: boolean;
  capabilities: { bulk; asyncBulk; balance; nativeOtp; nativeOtpVerify; deliveryReports: boolean };
  balance?: Balance;
  balanceError?: string;
}
```

Never throws because of balance errors; they are reported in `balanceError`.

### `parseWebhook(body, provider?)` → `DeliveryReport | null`

```ts
interface DeliveryReport {
  provider: ProviderName;
  messageId: string;
  status: "queued" | "sent" | "delivered" | "undelivered" | "failed" | "expired" | "unknown";
  providerStatus: string | null;
  to: string | null;
  occurredAt: Date | null;
  errorReason: string | null;
  raw: unknown;
}
```

### `refresh()` → `this`

Clears cached settings (`cacheMs`).

---

## Options in detail

### `SmsOtpOptions`

| | Default | |
|---|---|---|
| `store` | `MemoryOtpStore` | where codes are kept |
| `secret` | `SMS_OTP_SECRET`, or random with the memory store | HMAC key, ≥ 16 chars |
| `length` | 6 | 4–8 |
| `ttlSeconds` | 300 | |
| `maxAttempts` | 5 | |
| `cooldownSeconds` | 60 | 0 turns it off |
| `message` | built-in text | string with `{code}` `{minutes}` `{purpose}`, or a function |

### `TransportOptions` (`http`)

| | Default | |
|---|---|---|
| `timeoutMs` | 30000 | per attempt |
| `connectRetries` | 2 | only when the connection never opened |
| `retryDelayMs` | 1000 | |
| `fetch` | global `fetch` | |
| `onHttp` | | `(e: HttpEvent) => void` |

### `SmsClientHooks` (`hooks`)

```ts
onSent?(result: SendResult): void | Promise<void>;
onBulkSent?(result: BulkResult): void | Promise<void>;
onError?(error: SmsError, ctx: { provider: ProviderName; operation: string }): void | Promise<void>;
onFallback?(e: { from: ProviderName; to: ProviderName; error: SmsError }): void | Promise<void>;
```

---

## Helpers

| Function | |
|---|---|
| `normalizeEthiopianPhone(input, style?)` | `"international"` (2519…, default), `"e164"` (+2519…), `"local"` (09…). Throws `invalid_recipient`. |
| `isValidEthiopianMobile(input)` | `boolean` |
| `countSegments(text)` | `{ encoding, length, segments, perSegment, remaining }` |
| `detectEncoding(text)` | `"gsm7" \| "ucs2"` |
| `fillVars(text, vars)` | replaces `{name}` placeholders |
| `normalizeProviderName(input)` | alias → `"afro" \| "geez" \| "iconic" \| null` |
| `settingsFromEnv(env)` | the settings `createSms` reads from the environment |
| `parseDeliveryReport(body, provider?)` | same as `sms.parseWebhook` |
| `parseIconicWebhook`, `parseGeezCallback`, `parseAfroCallback` | provider-specific parsers |
| `verifyWebhookSecret(provided, expected)` | constant-time compare |
| `shouldReplaceStatus(current, next)` | ordering of delivery statuses |
| `isFinalStatus(status)` | `delivered`, `undelivered`, `failed`, `expired` |
| `canFallback(error)` | the fallback rule |
| `isSmsError(value)` | type guard |

---

## Lower-level API

`createSms` is built from these parts. Use them directly for full control.

### Provider factories

```ts
afro(config: ConfigSource<AfroConfig>, http?: TransportOptions): AfroProvider
geez(config: ConfigSource<GeezConfig>, http?: TransportOptions): GeezProvider
iconic(config: ConfigSource<IconicConfig>, http?: TransportOptions): IconicProvider
```

`config` is an object or a function returning one. Every provider has `name`, `capabilities`, `isConfigured()`, `send(message)`, and, where supported, `sendBulk(message)`, `getBalance()`, `sendNativeOtp(to, options)`, `verifyNativeOtp(to, verificationId, code)`.

`IconicProvider` adds `isTestKey()`, `sendBulkAsync(message, { idempotencyKey })`, `getBulkBatch(id)`, `listBulkContacts(id, { status, limit, offset })`, `pauseBulk(id)`, `resumeBulk(id)`, `cancelBulk(id)`.

### `createSmsClient`

```ts
const client = createSmsClient({
  providers: { iconic: iconic({ apiKey }), geez: geez({ apiKey: token }) },
  active: () => settings.get("sms_provider"),  // or "iconic"
  defaultProvider: "iconic",
  fallback: ["geez"],
  hooks,
});
await client.send({ to, text });
await client.sendBulk({ recipients, text });
await client.getBalance();
client.via("iconic");
await client.activeProvider();
await client.capabilities();
```

### `OtpManager`

```ts
new OtpManager({ store, secret, deliver: (to, text) => Promise<unknown>, length?, ttlSeconds?, maxAttempts?, cooldownSeconds?, message?, now? })
  .generate(phone, purpose)
  .send(phone, purpose)
  .verify(phone, purpose, code)   // note the argument order
```

### `OtpStore`

```ts
interface OtpStore {
  create(record: OtpRecord): Promise<void>;
  findLatest(phone: string, purpose: string): Promise<OtpRecord | null>;  // newest unused
  incrementAttempts(id: string): Promise<number>;                         // returns new count
  markUsed(id: string, at: Date): Promise<void | boolean>;                // false = already used
  invalidate(phone: string, purpose: string): Promise<void>;              // remove unused
}

interface OtpRecord {
  id: string; phone: string; purpose: string; codeHash: string;
  attempts: number; maxAttempts: number;
  expiresAt: Date; createdAt: Date; usedAt: Date | null;
}
```

---
