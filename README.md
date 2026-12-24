# ethio-sms-hub

[![npm](https://img.shields.io/npm/v/ethio-sms-hub.svg)](https://www.npmjs.com/package/ethio-sms-hub)
[![license](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![types](https://img.shields.io/badge/types-TypeScript-blue.svg)](https://www.npmjs.com/package/ethio-sms-hub)

Send SMS in Ethiopia through **AfroMessage**, **GeezSMS** or **IconicSMS** with one small API.

```ts
import { createSms } from "ethio-sms-hub";

const sms = createSms(); // reads your API key(s) from environment variables

await sms.send("0911223344", "ሰላም! Your order is ready.");
```

That is the whole setup. Switch providers by changing an environment variable, a database row or one line of code. Your sending code stays the same.

## Features

- **One API, three gateways**: `send`, `sendMany`, `balance`, OTP and delivery webhooks work the same everywhere
- **Zero config to start**: finds keys in environment variables and understands the names other projects already use
- **Dynamic**: provider, keys and sender can come from a database or admin screen and change without a restart
- **Built-in OTP**: secure codes (hashed, expiring, attempt-limited), sent through whichever provider is active
- **Safe fallback**: tries a second provider only when the first certainly did not send, so nobody gets the SMS twice
- **Friendly input**: `0911…`, `+251 911…`, `2519…` all work; `{name}` placeholders; IconicSMS lists over 1000 are split automatically
- **Typed errors**: one set of error codes for all providers
- TypeScript, ESM + CommonJS, Node ≥ 18.17, **no dependencies**

## Install

```bash
npm install ethio-sms-hub
```

## 30-second tour

```bash
# .env — set the key of the provider you use (any one is enough)
ICONIC_SMS_TOKEN=iconicsms_live_sk_...
# GEEZSMS_API_KEY=...
# AFRO_API_KEY=...
SMS_SENDER=MyShop
```

```ts
import { createSms } from "ethio-sms-hub";

const sms = createSms();

// one message
await sms.send("0911223344", "Hi {name}, your order is ready", { vars: { name: "Abebe" } });

// many numbers
await sms.sendMany(["0911223344", "0711223344"], "We open at 9 tomorrow.");

// OTP: generate, text and verify
await sms.otp.send("0911223344", "login");
const { valid } = await sms.otp.verify("0911223344", userInput, "login");

// balance of the active provider
const { available, currency } = await sms.balance();

// switch provider at runtime
sms.use("geez");
```

Or configure everything in code:

```ts
const sms = createSms({ provider: "iconic", apiKey: "iconicsms_live_sk_...", sender: "MyShop" });
```

Or load settings from your database:

```ts
const sms = createSms({
  config: async () => ({
    provider: await settings.get("sms_provider"),        // "afro" | "geez" | "iconic"
    iconic: { apiKey: await settings.get("iconic_key") },
    geez: { apiKey: await settings.get("geez_token"), senderId: "529" },
  }),
});
```

## Provider support

| | AfroMessage | GeezSMS | IconicSMS |
|---|:-:|:-:|:-:|
| `send` | ✅ | ✅ | ✅ |
| `sendMany` | ✅ | ✅ | ✅ (auto-split > 1000) |
| `balance` | — | ✅ | ✅ |
| `otp` (app-side) | ✅ | ✅ | ✅ |
| Provider OTP | send + verify | send | send |
| Async bulk ≤ 10 000 | — | — | ✅ |
| Delivery reports | callback | callback | webhook |

## Contents

1. [Getting started](#getting-started)
2. [Configuration](#configuration)
3. [Sending](#sending)
4. [OTP (verification codes)](#otp-verification-codes)
5. [Delivery reports (webhooks)](#delivery-reports-webhooks)
6. [Errors & fallback](#errors--fallback)
7. [Providers](#providers)
8. [Recipes](#recipes)
9. [API reference](#api-reference)
10. [Testing & troubleshooting](#testing--troubleshooting)

---

## Getting started

### Requirements

- Node.js **18.17 or newer** (the package uses the built-in `fetch`)
- An API key for at least one of:
  - **AfroMessage**: API token, optionally an identifier id and an approved sender name
  - **GeezSMS**: API token, optionally a short code id
  - **IconicSMS**: API key (`iconicsms_live_sk_…`), optionally a sender id

Works in TypeScript and JavaScript, with `import` (ESM) and `require` (CommonJS).

### Install

```bash
npm install ethio-sms-hub
```

### Your first SMS

#### 1. Put the key in the environment

Use a `.env` file (loaded by your framework, by `dotenv`, or by `node --env-file=.env`) or real environment variables:

```bash
ICONIC_SMS_TOKEN=iconicsms_live_sk_xxxxxxxxxxxxxxxx
SMS_SENDER=MyShop        # optional: approved sender name / short code
```

Using another provider? Set its key instead:

```bash
GEEZSMS_API_KEY=xxxxxxxx
# or
AFRO_API_KEY=eyJhbGciOi...
```

All accepted variable names are listed in [Configuration](#environment-variables).

#### 2. Send

```ts
import { createSms } from "ethio-sms-hub";
// CommonJS: const { createSms } = require("ethio-sms-hub");

const sms = createSms();

const result = await sms.send("0911223344", "Hello from MyShop!");
console.log(result);
// {
//   provider: "iconic",
//   messageId: "0b9a6f1e-…",
//   to: "251911223344",
//   status: "queued",
//   segments: 1,
//   cost: 0.35,
//   currency: "ETB",
//   raw: { … }              // the provider's response, secrets removed
// }
```

Create `sms` **once** (for example in `lib/sms.ts`) and import it wherever you need it. It holds no connection and reads its settings when you send.

#### 3. Handle errors

```ts
import { isSmsError } from "ethio-sms-hub";

try {
  await sms.send(phone, text);
} catch (err) {
  if (isSmsError(err)) {
    console.error(err.code, err.message); // e.g. "insufficient_balance"
  }
  throw err;
}
```

See [Errors & fallback](#errors--fallback) for every code.

### How the provider is chosen

You never have to name the provider. It is picked in this order:

1. `sms.use("geez")`, if you called it
2. `createSms({ provider: "geez" })`
3. `provider` returned by your `config()` loader (see [Configuration](#settings-from-a-database))
4. the `SMS_PROVIDER` environment variable
5. otherwise the **first provider that has an API key**, in the order afro → geez → iconic

So with only `ICONIC_SMS_TOKEN` set, everything goes through IconicSMS. With two or more keys, choose one with `SMS_PROVIDER=iconic`.

Provider names are forgiving:

| Provider | Accepted names |
|---|---|
| AfroMessage | `afro`, `AfroSMS`, `afromessage`, `1` |
| GeezSMS | `geez`, `GeezSMS`, `geez-sms`, `2` |
| IconicSMS | `iconic`, `IconicSMS`, `iconic-sms`, `3` |

Check what is set up:

```ts
console.table(await sms.status({ balance: true }));
// provider │ configured │ active │ balance
// afro     │ false      │ false  │
// geez     │ true       │ false  │ { available: 23053.19, currency: "ETB", … }
// iconic   │ true       │ true   │ { available: 1445, currency: "ETB", … }
```

### Phone numbers

Write numbers however your users type them:

| Input | Accepted |
|---|---|
| `0911223344`, `0711223344` | ✅ |
| `911223344` | ✅ |
| `251911223344`, `+251911223344`, `00251911223344` | ✅ |
| `+251 911 22 33 44`, `0911-223-344` | ✅ spaces, dashes and brackets are ignored |
| `0111223344` (landline), `12345` | ❌ `invalid_recipient`, nothing is sent |

Ethio Telecom (`09…`) and Safaricom (`07…`) mobiles are supported. Each provider gets the number in the format it needs. Results always use `2519XXXXXXXX`.

### Next steps

- [Configuration](#configuration): keys from a database, sender names, runtime switching
- [Sending](#sending): placeholders and bulk
- [OTP](#otp-verification-codes): verification codes in two calls

---

## Configuration

`createSms()` combines settings from three places. **Later layers win**:

```
1. environment variables        (lowest)
2. options passed to createSms()
3. your config() loader         (highest)
```

Blank values (`""`, `null`, `undefined`) never overwrite a value from an earlier layer. An empty field in an admin form therefore does not erase a key that is set in `.env`.

Settings are read **when you send** (unless you set `cacheMs`), so changes take effect without a restart.

---

### Environment variables

Set only what you need. Several names are accepted for each setting, so existing `.env` files usually work unchanged.

#### General

| Setting | Variable(s) | Example |
|---|---|---|
| Active provider | `SMS_PROVIDER`, `SMS_MODE` | `iconic`, `GeezSMS`, `afro`, `3` |
| Fallback providers | `SMS_FALLBACK` | `geez,afro` |
| Default sender (all providers) | `SMS_SENDER` | `MyShop` |
| OTP secret | `SMS_OTP_SECRET` | 32+ random characters |

#### AfroMessage

| Setting | Variable(s) |
|---|---|
| API token **(required)** | `AFRO_API_KEY`, `AFROMESSAGE_API_KEY`, `AFRO_SMS_TOKEN`, `AFRO_TOKEN` |
| Identifier id | `AFRO_IDENTIFIER_ID`, `AFROMESSAGE_IDENTIFIER_ID` |
| Sender name | `AFRO_SENDER_NAME`, `AFROMESSAGE_SENDER_NAME` |
| Status callback URL | `AFRO_CALLBACK_URL` |
| Base URL | `AFRO_BASE_URL` |

#### GeezSMS

| Setting | Variable(s) |
|---|---|
| API token **(required)** | `GEEZSMS_API_KEY`, `GEEZ_SMS_TOKEN`, `GEEZSMS_TOKEN`, `GEEZ_API_KEY` |
| Short code id | `GEEZSMS_SENDER_ID`, `GEEZ_SMS_SHORTCODE_ID`, `GEEZSMS_SHORTCODE_ID` |
| Base URL | `GEEZSMS_BASE_URL`, `GEEZ_SMS_BASE_URL` |

The GeezSMS token can also be the full URL copied from the dashboard (`…?token=XXXX`). The token is extracted for you.

#### IconicSMS

| Setting | Variable(s) |
|---|---|
| API key **(required)** | `ICONIC_SMS_TOKEN`, `ICONICSMS_API_KEY`, `ICONIC_API_KEY`, `ICONIC_SMS_API_KEY` |
| Sender id | `ICONIC_SMS_SENDER_ID`, `ICONICSMS_SENDER_ID` |
| Base URL | `ICONIC_SMS_BASE_URL`, `ICONICSMS_BASE_URL` |

#### Example `.env` with all three

```bash
SMS_PROVIDER=iconic
SMS_FALLBACK=geez
SMS_SENDER=MyShop

ICONIC_SMS_TOKEN=iconicsms_live_sk_...
GEEZSMS_API_KEY=...
GEEZ_SMS_SHORTCODE_ID=529
AFRO_API_KEY=...
AFRO_IDENTIFIER_ID=e80ad9d8-...

SMS_OTP_SECRET=change-me-to-a-long-random-string
```

#### Not using process.env

```ts
createSms({ env: false });                       // ignore the environment completely
createSms({ env: { ICONIC_SMS_TOKEN: "..." } }); // use this object instead of process.env
```

---

### Options in code

```ts
const sms = createSms({
  provider: "iconic",
  sender: "MyShop",
  iconic: { apiKey: process.env.MY_ICONIC_KEY, senderId: "MyShop" },
  geez: { apiKey: process.env.MY_GEEZ_TOKEN, senderId: "529" },
  afro: { apiKey: process.env.MY_AFRO_TOKEN, identifierId: "e80ad9d8-…", senderName: "MyShop" },
  fallback: ["geez"],
});
```

#### Shorthand for one provider

```ts
const sms = createSms({ provider: "geez", apiKey: "xxxx", sender: "529" });
```

`apiKey` needs `provider` so it knows which gateway the key belongs to.

#### Provider settings

| Option | AfroMessage (`afro`) | GeezSMS (`geez`) | IconicSMS (`iconic`) |
|---|---|---|---|
| `apiKey` | token (required) | token or dashboard URL (required) | API key (required) |
| sender | `senderName` | `senderId` (short code id) | `senderId` |
| other | `identifierId`, `callbackUrl` | | |
| `baseUrl` default | `https://api.afromessage.com/api` | `https://api.geezsms.com` | `https://api.iconicsms.et` |

The top-level `sender` fills in `senderName` (AfroMessage) or `senderId` (GeezSMS, IconicSMS) when the provider has no sender of its own.

Each provider option can also be:

- a **function**, called on every send: `iconic: async () => ({ apiKey: await vault.get("iconic") })`
- `false`, which disables that provider even when a key exists in the environment: `afro: false`

---

### Settings from a database

Admin screens often store the active provider and keys in a table. Pass a `config` loader that returns any part of the settings:

```ts
const sms = createSms({
  config: async () => {
    const s = await db.settings.getMany(["sms_provider", "iconic_key", "geez_token", "geez_shortcode", "sms_sender"]);
    return {
      provider: s.sms_provider,                  // "afro" | "geez" | "iconic" | an alias | null
      sender: s.sms_sender,
      iconic: { apiKey: s.iconic_key },
      geez: { apiKey: s.geez_token, senderId: s.geez_shortcode },
      // afro: { … }, fallback: ["geez"]
    };
  },
});
```

Every field is optional. Fields you leave out come from the options or the environment.

If the loader throws, the call fails with `SmsError("not_configured")`, and the original error is available as `err.cause`.

#### Caching

The loader runs **once per operation** (`send`, `sendMany`, `balance`, `status`), however many requests that operation makes. If it reads a database and you send a lot, cache the result; parallel sends then share one load:

```ts
const sms = createSms({ config: loadSettings, cacheMs: 60_000 }); // reload at most once a minute

// after an admin saves new settings:
sms.refresh(); // the next call reloads immediately
```

#### Only the provider is dynamic

```ts
createSms({ provider: () => db.settings.get("sms_provider") });
```

---

### Switching at runtime

```ts
sms.use("geez");     // everything goes through GeezSMS from now on (this process)
sms.use(null);       // back to the normal settings

await sms.send(phone, text, { provider: "afro" }); // only this message
await sms.active();  // "iconic": the provider the next send will use
```

`use()` takes priority over every other setting. It is useful in tests, scripts and for temporary switches.

---

### HTTP options

```ts
createSms({
  http: {
    timeoutMs: 30_000,     // per attempt (default 30 s)
    connectRetries: 2,     // retries when the connection could not be opened (default 2)
    retryDelayMs: 1000,    // wait between those retries (default 1 s)
    fetch: myFetch,        // custom fetch: proxies, tests
    onHttp: (e) => logger.debug(e), // every request: { provider, method, url, status, durationMs, attempt, error? }
  },
});
```

Retries happen **only** when the connection never opened (DNS failure, connection refused, connect timeout). In that case the gateway never saw the request, so retrying cannot send a message twice. A timeout after the request was sent is **not** retried. See [Errors & fallback](#errors--fallback).

Keys and OTP codes are removed from URLs in `onHttp`, from error messages and from `raw`.

Base URLs must use `https://`; `http://` is refused (except `localhost`, for test servers) so a key is never sent unencrypted.

---

### All options

| Option | Type | Default | |
|---|---|---|---|
| `provider` | name, alias or `() => name` | auto | Active provider |
| `apiKey` | `string` | | Key for `provider` (shorthand) |
| `sender` | `string` | `SMS_SENDER` | Default sender for all providers |
| `afro` / `geez` / `iconic` | object, function or `false` | from env | Provider settings |
| `fallback` | `string[]` | `SMS_FALLBACK` or none | Providers to try if the active one fails safely |
| `config` | `() => settings` | | Dynamic loader, highest priority |
| `cacheMs` | `number` | `0` | Cache resolved settings |
| `env` | `boolean` or object | `true` | Where environment variables come from |
| `http` | object | | Timeouts, retries, fetch, logging |
| `otp` | object | | See [OTP](#otp-options) |
| `hooks` | object | | `onSent`, `onBulkSent`, `onError`, `onFallback`; see [Errors](#hooks) |

---

## Sending

### One message: `send`

```ts
await sms.send("0911223344", "Your order #1042 is ready for pickup.");
```

#### Options

```ts
await sms.send("0911223344", "Hi {name}, your balance is {amount} ETB", {
  vars: { name: "Abebe", amount: 250 },   // fills {placeholders}
  sender: "MyShop",                       // override the default sender for this message
  callbackUrl: "https://myapp.et/webhooks/sms/SECRET", // delivery report URL (where the provider supports it)
  provider: "geez",                       // send this one through another provider
});
```

- `{placeholder}`s without a value are left as they are.
- `sender` must be approved by the provider. An unapproved sender gives `invalid_sender`.

#### Object form

If you prefer, pass one object:

```ts
await sms.send({ to: "0911223344", text: "Hello", sender: "MyShop", callbackUrl, provider: "iconic" });
```

#### Result

```ts
{
  provider: "iconic",          // who sent it
  messageId: "0b9a6f1e-…",     // keep this to match delivery reports
  to: "251911223344",          // normalized number
  status: "queued",            // "queued" (accepted, being sent) or "sent"
  segments: 1,                 // when the provider reports it
  cost: 0.35,                  // when the provider reports it
  currency: "ETB",
  raw: { … }                   // provider response, secrets removed
}
```

| Provider | `status` | `messageId` | `segments` / `cost` |
|---|---|---|---|
| AfroMessage | `queued` | `response.message_id` | — |
| GeezSMS | `sent` | `data.api_log_id` | ✅ |
| IconicSMS | `queued` | message id | ✅ |

The final result (delivered or failed) arrives later as a [delivery report](#delivery-reports-webhooks).

---

### Many numbers: `sendMany`

```ts
const r = await sms.sendMany(["0911223344", "0711223344", "+251922334455"], "Shop opens at 9 tomorrow.");
```

#### Personalize with first and last names

Use `[[fname]]` and `[[lname]]`. They are filled for each recipient:

```ts
await sms.sendMany(
  [
    { to: "0911223344", firstName: "Abebe", lastName: "Kebede" },
    { to: "0711223344", firstName: "Sara" },
    "0922334455",                                  // plain numbers can be mixed in
  ],
  "Hello [[fname]], your invoice is ready.",
);
```

#### Options

```ts
await sms.sendMany(recipients, text, {
  sender: "MyShop",
  callbackUrl: "https://myapp.et/webhooks/sms/SECRET",
  campaign: "december-promo",   // AfroMessage campaign name
  provider: "iconic",
});
// or: sms.sendMany({ recipients, text, sender, callbackUrl, campaign, provider })
```

#### Result

```ts
{
  provider: "iconic",
  batchId: "…" | null,
  accepted: [{ index: 0, to: "251911223344", messageId: "m1" | null }, …],
  rejected: [{ index: 2, to: "251922334455", code: "invalid_recipient", reason: "…" }],
  cost: 1.05, currency: "ETB",
  raw: …
}
```

`index` is the position in the list you passed in, so you can match results to your own records.

#### Large lists

| Provider | One request | What `sendMany` does |
|---|---|---|
| IconicSMS | ≤ 1000 numbers | **splits automatically** into requests of 1000 and merges the results |
| GeezSMS | no documented limit | one request |
| AfroMessage | no documented limit | one request (or `/send` when there is only one number) |

For IconicSMS lists up to 10 000 that should be processed in the background, with pause and resume, use [async bulk](#iconicsms-async-bulk).

AfroMessage and GeezSMS accept the batch as a whole and do not return per-number message ids (`messageId: null`).

---

### Sender names

The sender comes from the first of these that is set:

1. `sender` passed to `send` / `sendMany`
2. the provider's own setting (`senderName` for AfroMessage, `senderId` for the others)
3. the global `sender` option or `SMS_SENDER`
4. the provider's default sender for your account

---

### Message length and Amharic

SMS has a size limit per segment. Text using only basic Latin characters (GSM-7) fits **160** characters in one segment; longer text uses segments of **153**. Any Amharic (Ge'ez) character or emoji switches the whole message to UCS-2: **70** characters, then **67** per segment. Providers charge per segment.

Check before sending:

```ts
import { countSegments } from "ethio-sms-hub";

countSegments("Hello");                 // { encoding: "gsm7", length: 5, segments: 1, perSegment: 160, remaining: 155 }
countSegments("ሰላም ".repeat(30));       // { encoding: "ucs2", length: 120, segments: 2, perSegment: 67, remaining: 14 }
```

---

### Balance

```ts
const b = await sms.balance();          // active provider
await sms.balance("geez");              // a specific one
// { provider: "geez", available: 23053.19, reserved: 0, currency: "ETB", smsUnits: 80185, raw }
```

AfroMessage has no balance API, so `balance()` throws `unsupported` for it. Use `sms.status({ balance: true })` to see every configured provider at once without errors being thrown.

---

### Validating numbers yourself

```ts
import { isValidEthiopianMobile, normalizeEthiopianPhone } from "ethio-sms-hub";

isValidEthiopianMobile("0911 22 33 44");              // true
normalizeEthiopianPhone("0911223344");                // "251911223344"
normalizeEthiopianPhone("0911223344", "e164");        // "+251911223344"
normalizeEthiopianPhone("+251911223344", "local");    // "0911223344"
normalizeEthiopianPhone("0111223344");                // throws SmsError("invalid_recipient")
```

---

## OTP (verification codes)

`sms.otp` generates a code, texts it through the active provider, and verifies what the user types. It works the same with all three providers.

```ts
// 1. user asks for a code
await sms.otp.send("0911223344", "login");

// 2. user types the code
const result = await sms.otp.verify("0911223344", "482913", "login");

if (result.valid) {
  // log the user in
} else {
  // result.reason: "invalid_code" | "expired" | "used" | "too_many_attempts" | "not_found"
  // result.attemptsLeft: number (for "invalid_code")
}
```

The `purpose` (`"login"`, `"password_reset"`, `"phone_change"`, …) keeps codes for different actions apart. It defaults to `"default"`.

### What it does for you

- Codes come from `crypto.randomInt`: 6 digits by default.
- Only an **HMAC-SHA256 hash** is stored, never the code itself.
- Codes expire (5 minutes by default) and allow a limited number of wrong guesses (5 by default).
- One live code per phone + purpose. Requesting a new code replaces the old one.
- If the SMS cannot be sent, the code is removed and the error is thrown.
- A used code cannot be used again, even by two requests at the same moment.
- Each guess is counted **before** it is checked, so firing many guesses in parallel still allows only `maxAttempts`.
- A new code for the same phone + purpose can be requested only every 60 seconds by default, which limits SMS-pumping abuse (attackers triggering paid SMS).
- Phone numbers are normalized, so `0911…` and `+251911…` match.

`otp.send` returns `{ id, phone, purpose, expiresAt }` and **never** the code, so it cannot leak into an API response by accident.

### OTP options

```ts
const sms = createSms({
  otp: {
    length: 6,             // 4–8 digits (default 6)
    ttlSeconds: 300,       // lifetime (default 5 minutes)
    maxAttempts: 5,        // wrong guesses per code (default 5)
    cooldownSeconds: 60,   // minimum wait before another code for the same phone + purpose (default 60, 0 = off)
    message: "Your MyShop code is {code}. It expires in {minutes} minutes.",
    secret: process.env.SMS_OTP_SECRET, // HMAC key, see below
    store: myDatabaseStore,              // see below (default: in memory)
  },
});
```

`message` can be a string with `{code}`, `{minutes}` and `{purpose}`, or a function:

```ts
message: (code, minutes, purpose) =>
  purpose === "password_reset"
    ? `Password reset code: ${code}. Valid for ${minutes} min.`
    : `Your login code is ${code}.`,
```

The default message is `Your verification code is {code}. It expires in {minutes} minutes. Do not share it.`

#### Cooldown

With `cooldownSeconds`, asking again too soon throws `OtpError` with `code: "cooldown"`:

```ts
import { OtpError } from "ethio-sms-hub";

try {
  await sms.otp.send(phone, "login");
} catch (e) {
  if (e instanceof OtpError && e.code === "cooldown") {
    return res.status(429).json({ retryAfter: e.retryAfterSeconds });
  }
  throw e;
}
```

### Storage

By default codes are kept **in memory**. That is fine for development and for a single server process, but codes are lost on restart and are not shared between servers.

For production, store codes in your database by implementing `OtpStore` (5 small functions), and set a fixed secret.

#### The secret

The secret is the key for hashing codes. With the memory store a random secret is generated for you. With your own store you **must** set one (`otp.secret` or `SMS_OTP_SECRET`, at least 16 characters), so that codes created before a restart can still be verified. Keep it out of the database.

```bash
# generate one
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

#### Table

```sql
CREATE TABLE otp_codes (
  id            TEXT PRIMARY KEY,
  phone         TEXT NOT NULL,          -- 2519XXXXXXXX
  purpose       TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL,
  expires_at    TIMESTAMP NOT NULL,
  created_at    TIMESTAMP NOT NULL,
  used_at       TIMESTAMP NULL
);
CREATE INDEX otp_codes_lookup ON otp_codes (phone, purpose, created_at);
```

Two rules keep a database store safe under parallel requests:

- `incrementAttempts` must be **atomic** (`attempts = attempts + 1 … RETURNING attempts`, never read-then-write).
- `markUsed` should only update an unused row and return `false` when nothing changed, so one code cannot log in twice.

The examples below follow both.

#### Store (plain SQL with `pg`)

```ts
import type { OtpStore, OtpRecord } from "ethio-sms-hub";

const toRecord = (r: any): OtpRecord => ({
  id: r.id, phone: r.phone, purpose: r.purpose, codeHash: r.code_hash,
  attempts: r.attempts, maxAttempts: r.max_attempts,
  expiresAt: r.expires_at, createdAt: r.created_at, usedAt: r.used_at,
});

export const otpStore: OtpStore = {
  async create(r) {
    await pool.query(
      `INSERT INTO otp_codes (id, phone, purpose, code_hash, attempts, max_attempts, expires_at, created_at, used_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [r.id, r.phone, r.purpose, r.codeHash, r.attempts, r.maxAttempts, r.expiresAt, r.createdAt, r.usedAt],
    );
  },
  async findLatest(phone, purpose) {
    const { rows } = await pool.query(
      `SELECT * FROM otp_codes WHERE phone=$1 AND purpose=$2 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [phone, purpose],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  },
  async incrementAttempts(id) {
    const { rows } = await pool.query(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1 RETURNING attempts`, [id]);
    return rows[0].attempts;
  },
  async markUsed(id, at) {
    const r = await pool.query(`UPDATE otp_codes SET used_at=$2 WHERE id=$1 AND used_at IS NULL`, [id, at]);
    return r.rowCount === 1; // false: another request used the code first
  },
  async invalidate(phone, purpose) {
    await pool.query(`DELETE FROM otp_codes WHERE phone=$1 AND purpose=$2 AND used_at IS NULL`, [phone, purpose]);
  },
};

const sms = createSms({ otp: { store: otpStore } }); // secret from SMS_OTP_SECRET
```

#### Store with Drizzle

```ts
import { and, desc, eq, isNull, sql } from "drizzle-orm";

export const otpStore: OtpStore = {
  create: async (r) => { await db.insert(otpCodes).values(r); },
  findLatest: async (phone, purpose) =>
    (await db.query.otpCodes.findFirst({
      where: and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt)),
      orderBy: desc(otpCodes.createdAt),
    })) ?? null,
  incrementAttempts: async (id) => {
    const [row] = await db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(eq(otpCodes.id, id)).returning();
    return row!.attempts;
  },
  markUsed: async (id, at) =>
    (await db.update(otpCodes).set({ usedAt: at })
      .where(and(eq(otpCodes.id, id), isNull(otpCodes.usedAt))).returning()).length === 1,
  invalidate: async (phone, purpose) => {
    await db.delete(otpCodes).where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt)));
  },
};
```

#### Store with Prisma

```ts
export const otpStore: OtpStore = {
  create: async (r) => { await prisma.otpCode.create({ data: r }); },
  findLatest: (phone, purpose) =>
    prisma.otpCode.findFirst({ where: { phone, purpose, usedAt: null }, orderBy: { createdAt: "desc" } }),
  incrementAttempts: async (id) =>
    (await prisma.otpCode.update({ where: { id }, data: { attempts: { increment: 1 } } })).attempts,
  markUsed: async (id, at) =>
    (await prisma.otpCode.updateMany({ where: { id, usedAt: null }, data: { usedAt: at } })).count === 1,
  invalidate: async (phone, purpose) => { await prisma.otpCode.deleteMany({ where: { phone, purpose, usedAt: null } }); },
};
```

Remove old rows now and then, for example `DELETE FROM otp_codes WHERE expires_at < now() - interval '1 day'`. The memory store has `prune()` for this.

### Sending the code another way

`otp.generate` creates and stores a code without sending it. Use it for email, voice or a messaging app:

```ts
const { code, expiresAt } = await sms.otp.generate("0911223344", "login");
await mailer.send(user.email, `Your code is ${code}`);
// later: sms.otp.verify("0911223344", input, "login")
```

### Standalone `OtpManager`

`sms.otp` is built on `OtpManager`. Use it directly to deliver through something other than `sms.send`:

```ts
import { OtpManager, MemoryOtpStore } from "ethio-sms-hub";

const otp = new OtpManager({
  store: new MemoryOtpStore(),
  secret: process.env.SMS_OTP_SECRET!,
  deliver: (to, text) => whatsapp.send(to, text),
});
await otp.send(phone, "login");
await otp.verify(phone, "login", code);   // note: purpose before code here
```

### Codes generated by the provider

AfroMessage, GeezSMS and IconicSMS can also generate codes themselves. The app-side `sms.otp` above is recommended because it works identically on every provider and lets you switch providers freely. If you need the provider's OTP, see [Providers](#provider-generated-otp).

### Security checklist

- Never return the code in an API response, and never log it.
- Rate-limit the "send code" endpoint per IP and per phone (`cooldownSeconds` covers the per-phone part).
- Keep `maxAttempts` low (3–5).
- Use different `purpose` values for different actions.
- Use a persistent store and a fixed `SMS_OTP_SECRET` when running more than one server.

---

## Delivery reports (webhooks)

`send` tells you the gateway **accepted** the message (`queued` / `sent`). Whether it reached the phone arrives later, when the gateway calls a URL in your app.

| Provider | How the URL is set | Format |
|---|---|---|
| IconicSMS | in the IconicSMS dashboard (webhooks) | JSON `{ type: "message.delivered", data: { object: "message", id, status, … } }` |
| GeezSMS | `callbackUrl` on each send | `{ message_status, api_log_id, phone, … }` |
| AfroMessage | `callbackUrl` on each send, or `AFRO_CALLBACK_URL` | not documented; read as well as possible |

### Parse any provider with one call

```ts
const report = sms.parseWebhook(req.body);
// {
//   provider: "iconic",
//   messageId: "0b9a6f1e-…",      // same as SendResult.messageId
//   status: "delivered",          // queued | sent | delivered | undelivered | failed | expired | unknown
//   providerStatus: "DELIVRD",    // the provider's own text
//   to: "251911223344",
//   occurredAt: Date,
//   errorReason: null | "…",
//   raw: { … }
// }
```

The provider is detected from the body. If each provider has its own URL, name it to skip detection: `sms.parseWebhook(req.body, "geez")`.

`parseWebhook` accepts a parsed object, a JSON string, a form-encoded string or `URLSearchParams`. It returns `null` for bodies that are not about a message (for example other IconicSMS events). Acknowledge those anyway.

### Securing the URL

None of the three gateways sign their requests. Put a long random secret **in the URL** and check it:

```
https://myapp.et/webhooks/sms/6f1c9a0e7b3d4c2a9e8f…
```

```ts
import { verifyWebhookSecret } from "ethio-sms-hub";

if (!verifyWebhookSecret(req.params.secret, process.env.SMS_WEBHOOK_SECRET)) {
  return res.sendStatus(403);
}
```

`verifyWebhookSecret` compares in constant time and returns `false` when either value is empty.

### Full example (Express)

```ts
import express from "express";
import { shouldReplaceStatus, verifyWebhookSecret } from "ethio-sms-hub";
import { sms } from "./lib/sms";

const app = express();

app.all(
  "/webhooks/sms/:secret",
  express.json(),
  express.urlencoded({ extended: false }),
  async (req, res) => {
    if (!verifyWebhookSecret(req.params.secret, process.env.SMS_WEBHOOK_SECRET)) return res.sendStatus(403);

    // AfroMessage may call with query parameters instead of a body
    const body = Object.keys(req.body ?? {}).length ? req.body : req.query;
    const report = sms.parseWebhook(body);

    if (report) {
      const log = await db.smsLogs.findByMessageId(report.messageId);
      if (log && shouldReplaceStatus(log.status, report.status)) {
        await db.smsLogs.update(log.id, {
          status: report.status,
          deliveredAt: report.status === "delivered" ? report.occurredAt : null,
          error: report.errorReason,
        });
      }
    }

    res.json({ ok: true }); // always answer 2xx, or the gateway retries
  },
);
```

Pass the URL when sending (GeezSMS, AfroMessage):

```ts
await sms.send(phone, text, { callbackUrl: `https://myapp.et/webhooks/sms/${process.env.SMS_WEBHOOK_SECRET}` });
```

### Out-of-order reports

Reports can arrive late or twice. `shouldReplaceStatus(current, next)` returns `true` only if `next` moves the message forward. For example, a late `sent` never overwrites `delivered`.

```ts
import { isFinalStatus, shouldReplaceStatus } from "ethio-sms-hub";

shouldReplaceStatus("delivered", "sent");   // false
shouldReplaceStatus("queued", "delivered"); // true
isFinalStatus("failed");                    // true: no more reports expected
```

### Status meanings

| `status` | Meaning |
|---|---|
| `queued` | accepted by the gateway, not yet handed to the operator |
| `sent` | handed to the operator (GeezSMS `success` maps here, because it does not confirm delivery) |
| `delivered` | the phone received it |
| `undelivered` | the operator could not deliver it (phone off too long, invalid number, …) |
| `failed` | the gateway could not send it |
| `expired` | gave up after the validity period |
| `unknown` | status text not recognized; see `providerStatus` and `raw` |

### Provider-specific parsers

`parseIconicWebhook`, `parseGeezCallback` and `parseAfroCallback` are exported too, if you prefer to call one directly.

---

## Errors & fallback

### SmsError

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

### Codes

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

### `deliveryUncertain`: avoid double SMS

If the request reached the gateway but the answer was lost (a timeout after connecting, a 5xx error, an unreadable success response), the message **may already be on its way**. These errors have `deliveryUncertain: true`.

- Don't resend automatically. The user might get two messages.
- For OTP, let the user press "resend" themselves.
- For important messages, wait for the [delivery report](#delivery-reports-webhooks), or check with the provider, before resending.

### Automatic retries

The package retries only when the **connection could not be opened** (DNS failure, connection refused, connect timeout). In those cases nothing reached the gateway, so a retry is always safe. Configure it with `http.connectRetries` and `http.retryDelayMs`. Nothing else is retried automatically.

### Fallback to another provider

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

### Hooks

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

### Logging HTTP traffic

```ts
createSms({ http: { onHttp: (e) => log.debug(e) } });
// { provider: "iconic", method: "POST", url: "https://api.iconicsms.et/api/v1/sms/send", status: 202, durationMs: 183, attempt: 1 }
```

Keys and codes are never included.

### OtpError

`sms.otp` throws `OtpError` (not `SmsError`) for its own problems:

| `code` | When |
|---|---|
| `cooldown` | a new code was requested too soon; see `retryAfterSeconds` |
| `invalid_config` | missing or short secret, bad length, … |

Sending errors during `otp.send` are `SmsError`s, as for `send`.

---

## Providers

Everything in the other guides works with every provider. This page covers the differences and the extra features some providers have.

### Comparison

| | AfroMessage | GeezSMS | IconicSMS |
|---|---|---|---|
| Name in code | `afro` | `geez` | `iconic` |
| Key setting | `apiKey` (token) | `apiKey` (token or dashboard URL) | `apiKey` (`iconicsms_live_sk_…`) |
| Sender setting | `senderName` (+ `identifierId`) | `senderId` (short code id) | `senderId` |
| Send result | `queued` | `sent`, with segments and cost | `queued`, with segments and cost |
| Bulk | ✅ | ✅ | ✅ 1000 per request (auto-split), async up to 10 000 |
| Balance | — | ✅ ETB + SMS units | ✅ available + reserved |
| Provider OTP | generate, send **and verify** | generate + send | generate + send |
| Delivery reports | callback URL per send | callback URL per send | webhook set in the dashboard |
| Error format | text | text | machine-readable codes |

Check features at runtime instead of hard-coding names:

```ts
const active = (await sms.status()).find((s) => s.active);
if (active?.capabilities.balance) console.log(await sms.balance());
// capabilities: { bulk, asyncBulk, balance, nativeOtp, nativeOtpVerify, deliveryReports }
```

### Reaching provider-only features

`sms.provider(name)` returns the provider object, typed by name. It uses the same settings (env, options, `config()`) as everything else:

```ts
const iconic = sms.provider("iconic");   // IconicProvider
const afro = sms.provider("afro");       // AfroProvider
```

---

### AfroMessage

- The **identifier id** (`identifierId`) selects which of your AfroMessage sender profiles is used. Without it, the account default is used.
- `sendMany` with personalized text (`[[fname]]`) sends a personalized message per recipient. With one recipient it uses the single send API.
- No balance API.

#### Provider OTP (send + verify)

```ts
const afro = sms.provider("afro");

const challenge = await afro.sendNativeOtp("0911223344", {
  length: 6,              // code length
  ttlSeconds: 300,
  type: "numeric",        // "numeric" | "alpha" | "alphanumeric"
  prefix: "Your MyShop code is",
  postfix: "Do not share it.",
});
// { provider: "afro", verificationId: "…", messageId, code, raw }

const r = await afro.verifyNativeOtp("0911223344", challenge.verificationId!, userInput);
// { valid: true } or { valid: false, reason: "…" }
```

A wrong or expired code gives `valid: false`. Bad credentials or server errors throw.

---

### GeezSMS

- `apiKey` can be the bare token or the full URL from the dashboard; `extractGeezToken(url)` is exported if you need it.
- `senderId` is the numeric **short code id** from your dashboard.
- Send results include `segments` (`sms_units`) and `cost` (`cost_etb`).
- `balance()` returns `available` in ETB and `smsUnits`, the number of SMS you can still send.
- Callback `message_status: "success"` is reported as `sent`, because GeezSMS does not say it means delivered.

#### Provider OTP

```ts
const r = await sms.provider("geez").sendNativeOtp("0911223344", { template: "Your code is [[code]]" });
r.code; // the code GeezSMS generated, if it returns one. Store it hashed; you verify it yourself.
```

---

### IconicSMS

- Uses the same request format as GeezSMS. Errors carry exact codes and a `requestId` for their support.
- **Test keys** (`iconicsms_test_sk_…`) go to a sandbox: messages are accepted but never delivered. `await sms.provider("iconic").isTestKey()`.
- **Keys can be restricted to server IPs** in the IconicSMS dashboard. A key that works on one server can give `invalid_credentials` on another.
- `sendMany` splits lists over 1000 into several requests automatically.

#### IconicSMS async bulk

For up to 10 000 numbers processed in the background:

```ts
const iconic = sms.provider("iconic");

const batch = await iconic.sendBulkAsync(
  { recipients, text: "Hello [[fname]]", sender: "MyShop" },
  { idempotencyKey: `promo-${campaign.id}` },   // optional; generated if omitted
);
// { batchId, status: "accepted", totalContacts, statusUrl, idempotencyKey, raw }

await iconic.getBulkBatch(batch.batchId);
// { status: "sending", processedContacts, counts, estimatedCost, currency, lastError, … }

await iconic.listBulkContacts(batch.batchId, { status: "failed", limit: 100, offset: 0 });
await iconic.pauseBulk(batch.batchId);
await iconic.resumeBulk(batch.batchId);
await iconic.cancelBulk(batch.batchId);        // messages already sent stay charged
```

**Idempotency:** if the request fails with a network error or timeout, retry with the **same** `idempotencyKey`. IconicSMS returns the original batch instead of sending everything twice. Save `batch.idempotencyKey` before retrying.

#### Provider OTP

```ts
const r = await sms.provider("iconic").sendNativeOtp("0911223344", { template: "Your MyShop code is [[code]]" });
r.code; // 6-digit code generated by IconicSMS. Store it hashed and verify it yourself.
```

---

### Provider-generated OTP

| | AfroMessage | GeezSMS | IconicSMS |
|---|---|---|---|
| Generates code | ✅ | ✅ | ✅ |
| Verifies code | ✅ `verifyNativeOtp` | you verify | you verify |

`raw` never contains the code. Never log `code` or send it to a browser.

The app-side [`sms.otp`](#otp-verification-codes) is usually simpler: it behaves the same on every provider, and switching providers does not affect codes already sent.

---

### Using a provider on its own

For full control, create providers directly, without `createSms`:

```ts
import { iconic, geez, afro } from "ethio-sms-hub";

const p = iconic({ apiKey: "…", senderId: "MyShop" }, { timeoutMs: 15_000 });
await p.send({ to: "0911223344", text: "Hi" });
```

There is also the older `createSmsClient({ providers, active, fallback, hooks })`, which takes provider objects. See the [API reference](#lower-level-api).

---

### Verified against the live gateways

Send, balance and OTP verification were checked against all three live gateways. Bulk, async bulk, provider OTP sending and webhook payloads follow the providers' published documentation and SDKs.

---

## Recipes

### One shared instance

```ts
// lib/sms.ts
import { createSms } from "ethio-sms-hub";

export const sms = createSms({
  sender: "MyShop",
  otp: { length: 6, cooldownSeconds: 60 },
});
```

Import `sms` everywhere. Don't create a new client per request: it works, but you lose the in-memory OTP store and cached settings.

---

### Express

```ts
import express from "express";
import { isSmsError, OtpError } from "ethio-sms-hub";
import { sms } from "./lib/sms";

const app = express();
app.use(express.json());

app.post("/auth/otp/request", async (req, res) => {
  try {
    await sms.otp.send(req.body.phone, "login");
    res.json({ ok: true });
  } catch (e) {
    if (e instanceof OtpError && e.code === "cooldown") return res.status(429).json({ retryAfter: e.retryAfterSeconds });
    if (isSmsError(e) && e.code === "invalid_recipient") return res.status(422).json({ error: "Invalid phone number" });
    console.error(isSmsError(e) ? e.toJSON() : e);
    res.status(502).json({ error: "Could not send SMS, try again" });
  }
});

app.post("/auth/otp/verify", async (req, res) => {
  const r = await sms.otp.verify(req.body.phone, req.body.code, "login");
  if (!r.valid) return res.status(400).json({ error: r.reason, attemptsLeft: r.attemptsLeft });
  // create the session…
  res.json({ ok: true });
});
```

---

### Next.js (App Router)

```ts
// app/api/sms/route.ts
import { NextResponse } from "next/server";
import { isSmsError } from "ethio-sms-hub";
import { sms } from "@/lib/sms";

export const runtime = "nodejs"; // not "edge"

export async function POST(req: Request) {
  const { phone, text } = await req.json();
  try {
    const r = await sms.send(phone, text);
    return NextResponse.json({ messageId: r.messageId });
  } catch (e) {
    const code = isSmsError(e) ? e.code : "unknown";
    return NextResponse.json({ error: code }, { status: code === "invalid_recipient" ? 422 : 502 });
  }
}
```

In a server action:

```ts
"use server";
import { sms } from "@/lib/sms";

export async function notifyCustomer(phone: string, orderId: string) {
  await sms.send(phone, "Order {id} is on the way", { vars: { id: orderId } });
}
```

---

### NestJS

```ts
// sms.module.ts
import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createSms, Sms } from "ethio-sms-hub";

@Global()
@Module({
  providers: [
    {
      provide: Sms,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createSms({ provider: config.get("SMS_PROVIDER"), sender: config.get("SMS_SENDER") }),
    },
  ],
  exports: [Sms],
})
export class SmsModule {}

// any service
@Injectable()
export class OrdersService {
  constructor(private readonly sms: Sms) {}
  notify(phone: string) {
    return this.sms.send(phone, "Your order shipped");
  }
}
```

---

### Admin-selectable provider (settings table)

Admins pick the active provider and enter keys in a settings page. Every send uses the current values:

```ts
export const sms = createSms({
  cacheMs: 30_000,
  config: async () => {
    const rows = await db.select().from(systemSettings).where(inArray(systemSettings.key, [
      "sms_active_provider", "afro_api_key", "afro_identifier_id", "afro_sender_name",
      "geezsms_api_key", "geezsms_shortcode_id", "iconicsms_api_key", "iconicsms_sender_id",
    ]));
    const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return {
      provider: s.sms_active_provider,
      afro: { apiKey: s.afro_api_key, identifierId: s.afro_identifier_id, senderName: s.afro_sender_name },
      geez: { apiKey: s.geezsms_api_key, senderId: s.geezsms_shortcode_id },
      iconic: { apiKey: s.iconicsms_api_key, senderId: s.iconicsms_sender_id },
    };
  },
});

// in the "save settings" handler:
await saveSettings(body);
sms.refresh();
```

Values missing in the table fall back to environment variables.

#### Settings page data

```ts
app.get("/admin/sms/status", async (_req, res) => {
  res.json(await sms.status({ balance: true }));
  // [{ provider, configured, active, capabilities, balance?, balanceError? }, …]
});

app.post("/admin/sms/test", async (req, res) => {
  const r = await sms.send(req.body.phone, "Test message from MyShop", { provider: req.body.provider });
  res.json({ provider: r.provider, messageId: r.messageId });
});
```

---

### Logging every SMS

```ts
export const sms = createSms({
  hooks: {
    onSent: async (r) => {
      await db.insert(smsLogs).values({ provider: r.provider, messageId: r.messageId, to: r.to, status: r.status, cost: r.cost });
    },
    onError: (err, ctx) => logger.warn({ ...ctx, ...err.toJSON() }, "sms failed"),
  },
});
```

Then update `sms_logs` from [delivery reports](#delivery-reports-webhooks).

---

### Background queue (BullMQ)

Send from a worker so a slow gateway never blocks a web request:

```ts
import { Queue, Worker, UnrecoverableError } from "bullmq";
import { isSmsError } from "ethio-sms-hub";

export const smsQueue = new Queue("sms", { connection });

new Worker("sms", async (job) => {
  try {
    await sms.send(job.data.to, job.data.text);
  } catch (e) {
    // Only let the queue retry when it is safe and useful
    if (isSmsError(e) && e.retryable && !e.deliveryUncertain) throw e;
    throw new UnrecoverableError(String((e as Error).message));
  }
}, { connection });

await smsQueue.add("send", { to: "0911223344", text: "Hi" }, { attempts: 3, backoff: { type: "exponential", delay: 5000 } });
```

---

### Templates

Keep message texts in one place:

```ts
const templates = {
  orderReady: "Hi {name}, order #{order} is ready for pickup.",
  paymentReceived: "We received {amount} ETB. Thank you, {name}!",
} as const;

await sms.send(customer.phone, templates.orderReady, { vars: { name: customer.firstName, order: 1042 } });
```

---

### Low-balance alert

```ts
setInterval(async () => {
  for (const s of await sms.status({ balance: true })) {
    if (s.balance && s.balance.available < 100) await notifyAdmins(`${s.provider} balance low: ${s.balance.available} ${s.balance.currency}`);
  }
}, 60 * 60 * 1000);
```

---

### Scripts / CLI

```ts
// scripts/send.ts → npx tsx --env-file=.env scripts/send.ts 0911223344 "Hello"
import { createSms } from "ethio-sms-hub";
const [to, text] = process.argv.slice(2);
console.log(await createSms().send(to!, text!));
```

---

## API reference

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

### `createSms(options?): Sms`

Creates a client. All options are optional. See [Configuration](#all-options).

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

### `Sms` methods

#### `send(to, text, options?)` / `send(message)` → `Promise<SendResult>`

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

#### `sendMany(recipients, text, options?)` / `sendMany(message)` → `Promise<BulkResult>`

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

#### `balance(provider?)` → `Promise<Balance>`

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

#### `otp.send(phone, purpose = "default")` → `Promise<IssuedOtp>`

```ts
interface IssuedOtp { id: string; phone: string; purpose: string; expiresAt: Date }
```

#### `otp.verify(phone, code, purpose = "default")` → `Promise<OtpVerifyResult>`

```ts
type OtpVerifyResult =
  | { valid: true; record: OtpRecord }
  | { valid: false; reason: "not_found" | "expired" | "used" | "too_many_attempts" | "invalid_code"; attemptsLeft?: number };
```

#### `otp.generate(phone, purpose = "default")` → `Promise<IssuedOtp & { code: string }>`

Creates and stores a code without sending it.

#### `use(provider | null)` → `this`

Forces a provider for this process. `null` removes the override.

#### `active()` → `Promise<ProviderName>`

The provider the next send will use. Throws `not_configured` if there is none.

#### `provider(name)` → `AfroProvider | GeezProvider | IconicProvider`

The provider object for provider-only features. See [Providers](#providers).

#### `status({ balance? })` → `Promise<ProviderStatus[]>`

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

#### `parseWebhook(body, provider?)` → `DeliveryReport | null`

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

#### `refresh()` → `this`

Clears cached settings (`cacheMs`).

---

### Options in detail

#### `SmsOtpOptions`

| | Default | |
|---|---|---|
| `store` | `MemoryOtpStore` | where codes are kept |
| `secret` | `SMS_OTP_SECRET`, or random with the memory store | HMAC key, ≥ 16 chars |
| `length` | 6 | 4–8 |
| `ttlSeconds` | 300 | |
| `maxAttempts` | 5 | |
| `cooldownSeconds` | 60 | 0 turns it off |
| `message` | built-in text | string with `{code}` `{minutes}` `{purpose}`, or a function |

#### `TransportOptions` (`http`)

| | Default | |
|---|---|---|
| `timeoutMs` | 30000 | per attempt |
| `connectRetries` | 2 | only when the connection never opened |
| `retryDelayMs` | 1000 | |
| `fetch` | global `fetch` | |
| `onHttp` | | `(e: HttpEvent) => void` |

#### `SmsClientHooks` (`hooks`)

```ts
onSent?(result: SendResult): void | Promise<void>;
onBulkSent?(result: BulkResult): void | Promise<void>;
onError?(error: SmsError, ctx: { provider: ProviderName; operation: string }): void | Promise<void>;
onFallback?(e: { from: ProviderName; to: ProviderName; error: SmsError }): void | Promise<void>;
```

---

### Helpers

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

### Lower-level API

`createSms` is built from these parts. Use them directly for full control.

#### Provider factories

```ts
afro(config: ConfigSource<AfroConfig>, http?: TransportOptions): AfroProvider
geez(config: ConfigSource<GeezConfig>, http?: TransportOptions): GeezProvider
iconic(config: ConfigSource<IconicConfig>, http?: TransportOptions): IconicProvider
```

`config` is an object or a function returning one. Every provider has `name`, `capabilities`, `isConfigured()`, `send(message)`, and, where supported, `sendBulk(message)`, `getBalance()`, `sendNativeOtp(to, options)`, `verifyNativeOtp(to, verificationId, code)`.

`IconicProvider` adds `isTestKey()`, `sendBulkAsync(message, { idempotencyKey })`, `getBulkBatch(id)`, `listBulkContacts(id, { status, limit, offset })`, `pauseBulk(id)`, `resumeBulk(id)`, `cancelBulk(id)`.

#### `createSmsClient`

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

#### `OtpManager`

```ts
new OtpManager({ store, secret, deliver: (to, text) => Promise<unknown>, length?, ttlSeconds?, maxAttempts?, cooldownSeconds?, message?, now? })
  .generate(phone, purpose)
  .send(phone, purpose)
  .verify(phone, purpose, code)   // note the argument order
```

#### `OtpStore`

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

## Testing & troubleshooting

### Testing your app without sending SMS

#### Option 1: a fake `fetch`

Pass `http.fetch` and nothing goes over the network:

```ts
import { createSms } from "ethio-sms-hub";

const sent: any[] = [];
const fakeFetch = (async (url: string, init: RequestInit) => {
  sent.push({ url, body: init.body });
  return new Response(JSON.stringify({ error: false, data: { api_log_id: 1 } }), { status: 200 });
}) as typeof fetch;

const sms = createSms({ env: false, provider: "geez", apiKey: "test", http: { fetch: fakeFetch } });

await sms.send("0911223344", "hello");
expect(sent).toHaveLength(1);
```

#### Option 2: mock the module

```ts
// vitest
vi.mock("./lib/sms", () => ({
  sms: {
    send: vi.fn().mockResolvedValue({ provider: "iconic", messageId: "test", to: "251911223344", status: "queued", raw: {} }),
    otp: { send: vi.fn(), verify: vi.fn().mockResolvedValue({ valid: true }) },
  },
}));
```

#### Option 3: an IconicSMS test key

Keys starting with `iconicsms_test_sk_` are accepted by IconicSMS but never delivered and never charged.

#### Testing OTP

Use `otp.generate` to get the code in a test, then `otp.verify`:

```ts
const { code } = await sms.otp.generate("0911223344", "login");
expect(await sms.otp.verify("0911223344", code, "login")).toMatchObject({ valid: true });
```

---

### Live checks for this package

The package repository has a separate live test that talks to the real gateways. It is **never** part of `npm test`.

```bash
cp .env.example .env     # PowerShell: Copy-Item .env.example .env
# fill in the keys you have
npm run test:live
```

- Without `TEKOPIA_SMS_LIVE_TO`, it only checks credentials and balance. **No SMS is sent.**
- With `TEKOPIA_SMS_LIVE_TO=09…`, it also sends one real SMS per configured provider, **which costs money**. Clear it afterwards.
- Keys are never printed, only their length and last 4 characters.

---

### Troubleshooting

#### `not_configured: No SMS provider is configured`

No API key was found. Check that:

- the variable name is one of those in [Configuration](#environment-variables);
- the `.env` file is actually loaded (Node does not load it by itself: use `node --env-file=.env`, `dotenv`, or your framework);
- the value is not empty and not wrapped in extra quotes.

`await sms.status()` shows which providers are configured.

#### `invalid_credentials` but the key works somewhere else

- **IconicSMS keys can be restricted to IP addresses.** A key allowed on one server is rejected from your laptop or a new server. Add the IP in the IconicSMS dashboard, or create a key for this machine.
- Check for copy mistakes: missing characters, a key from a different account, or a masked key (`…****`) copied from the dashboard.
- GeezSMS: if you pasted the dashboard URL, make sure it is complete (`…?token=…`).

#### `network: Could not reach api.… (UND_ERR_CONNECT_TIMEOUT)`

The server could not connect to the gateway. It is retried automatically (`http.connectRetries`). If it keeps failing:

- check firewall and outbound HTTPS rules on the server;
- check DNS (`nslookup api.iconicsms.et`);
- behind a proxy, pass a proxy-aware `http.fetch`.

#### `timeout`

The gateway took longer than `http.timeoutMs` to answer. The message **may** have been sent (`deliveryUncertain`). Don't resend automatically; see [Errors](#deliveryuncertain-avoid-double-sms).

#### `invalid_recipient` before anything is sent

The number is not an Ethiopian mobile (`09…` / `07…`). Landlines (`011…`) and foreign numbers are rejected by the package itself.

#### `invalid_sender`

The sender name or short code is not approved for your account. Remove `sender` to use the account default, or ask the provider to approve it.

#### Amharic messages cost more than expected

Amharic text uses UCS-2: 70 characters per SMS, then 67 per part. Check with `countSegments(text)`.

#### OTP codes stop working after a restart

You are using the in-memory store, or no fixed secret. Use a database store **and** `SMS_OTP_SECRET`. See [OTP → Storage](#storage).

#### Settings changes in the admin page are ignored

- With `cacheMs`, call `sms.refresh()` after saving.
- Check whether `sms.use(...)` was called somewhere: it overrides every other setting.
- `provider` passed to `createSms` overrides the provider returned by `config()`. Remove it if the provider should come from the database.

#### PowerShell: `VAR=value command` does not work

That is bash syntax. In PowerShell use `$env:SMS_PROVIDER = "geez"; npm start`, or put the values in `.env`.

#### `ERR_REQUIRE_ESM` / import problems

The package ships both ESM and CommonJS. `import { createSms } from "ethio-sms-hub"` and `const { createSms } = require("ethio-sms-hub")` both work. Use Node 18.17+.

#### Edge runtimes

The package uses `node:crypto` and is meant for Node.js. On Next.js, use `export const runtime = "nodejs"`.

---

## License

[MIT](LICENSE) © Tekopia
