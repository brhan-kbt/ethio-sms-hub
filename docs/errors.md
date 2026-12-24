---
title: Errors & Fallback
nav_order: 7
layout: default
---

## SmsError

Every failure from a provider is an `SmsError`, with the same codes for all three providers.

```ts
import { isSmsError } from "ethio-sms-hub";

try {
  await sms.send(phone, text);
} catch (err) {
  if (!isSmsError(err)) throw err;

  err.code;              // see the table below
  err.message;           // readable text, secrets removed
  err.provider;          // "afro" | "geez" | "iconic"
  err.httpStatus;        // e.g. 401
  err.retryable;         // the same request may succeed if retried later
  err.deliveryUncertain; // the gateway MAY have accepted the message
  err.requestId;         // IconicSMS request id, for their support
  err.details;           // field errors etc.
  err.raw;               // provider response, secrets removed
  err.toJSON();          // safe to log
}
```

## Codes

| `code` | Meaning | What to do |
|---|---|---|
| `not_configured` | no API key, unknown provider, or `config()` failed | check settings / env variables |
| `invalid_credentials` | the key was rejected | check the key (and, for IconicSMS, the server IP allow-list) |
| `insufficient_balance` | not enough credit | top up |
| `invalid_recipient` | not an Ethiopian mobile, or refused by the gateway | ask the user to correct the number |
| `invalid_sender` | sender name / short code not approved | use an approved sender |
| `message_too_long` | text over the provider's limit | shorten it |
| `validation_failed` | other bad input (empty text, no recipients, …) | fix the request |
| `conflict` | IconicSMS idempotency or batch state conflict | see the message |
| `rate_limited` | too many requests | retry later (`retryable: true`) |
| `network` | the gateway could not be reached | retry later |
| `timeout` | no answer in time | **don't resend blindly**, see below |
| `invalid_response` | the gateway answered with something unreadable | check `raw` |
| `provider_error` | any other gateway error | check `message` / `raw` |
| `unsupported` | the provider has no such feature (e.g. AfroMessage balance) | use another provider |

IconicSMS returns machine-readable error codes, and they are mapped exactly. AfroMessage and GeezSMS return text, which is classified by keywords and then by HTTP status.

## `deliveryUncertain`: avoid double SMS

If the request reached the gateway but the answer was lost (a timeout after connecting, a 5xx error, an unreadable success response), the message **may already be on its way**. These errors have `deliveryUncertain: true`.

- Don't resend automatically. The user might get two messages.
- For OTP, let the user press "resend" themselves.
- For important messages, wait for the [delivery report](webhooks.html), or check with the provider, before resending.

## Automatic retries

The package retries only when the **connection could not be opened** (DNS failure, connection refused, connect timeout). In those cases nothing reached the gateway, so a retry is always safe. Configure it with `http.connectRetries` and `http.retryDelayMs`. Nothing else is retried automatically.

## Fallback to another provider

```ts
createSms({ fallback: ["geez", "afro"] });   // or SMS_FALLBACK=geez,afro
```

If the active provider fails, the next configured provider in the list is tried, but **only when it is certain the first did not send**:

| Error | Fallback? |
|---|---|
| `insufficient_balance`, `invalid_credentials`, `not_configured`, `network` (no connection), `rate_limited`, `invalid_sender` | ✅ yes |
| anything with `deliveryUncertain: true` (`timeout`, 5xx, …) | ❌ no, to avoid a duplicate |
| `invalid_recipient`, `message_too_long` | ❌ no, it would fail everywhere |

Providers without an API key are skipped. `send(…, { provider })` never falls back.

You can apply the same rule in your own code: `canFallback(error)`.

## Hooks

Hooks let you log or store every message without wrapping each call:

```ts
const sms = createSms({
  hooks: {
    onSent: (r) => db.smsLogs.insert({ provider: r.provider, messageId: r.messageId, to: r.to, status: r.status }),
    onBulkSent: (r) => log.info(`bulk via ${r.provider}: ${r.accepted.length} ok, ${r.rejected.length} rejected`),
    onError: (err, { provider, operation }) => log.warn({ provider, operation, ...err.toJSON() }),
    onFallback: ({ from, to, error }) => alert(`SMS fell back ${from} → ${to}: ${error.code}`),
  },
});
```

Hooks are awaited. If a hook throws, that error reaches the caller, so keep them light or catch inside them.

## Logging HTTP traffic

```ts
createSms({ http: { onHttp: (e) => log.debug(e) } });
// { provider: "iconic", method: "POST", url: "https://api.iconicsms.et/api/v1/sms/send", status: 202, durationMs: 183, attempt: 1 }
```

Keys and codes are never included.

## OtpError

`sms.otp` throws `OtpError` (not `SmsError`) for its own problems:

| `code` | When |
|---|---|
| `cooldown` | a new code was requested too soon; see `retryAfterSeconds` |
| `invalid_config` | missing or short secret, bad length, … |

Sending errors during `otp.send` are `SmsError`s, as for `send`.

---
