---
title: Getting Started
nav_order: 2
layout: default
---

## Requirements

- Node.js **18.17 or newer** (the package uses the built-in `fetch`)
- An API key for at least one of:
  - **AfroMessage**: API token, optionally an identifier id and an approved sender name
  - **GeezSMS**: API token, optionally a short code id
  - **IconicSMS**: API key (`iconicsms_live_sk_…`), optionally a sender id

Works in TypeScript and JavaScript, with `import` (ESM) and `require` (CommonJS).

## Install

```bash
npm install ethio-sms-hub
```

## Your first SMS

### 1. Put the key in the environment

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

All accepted variable names are listed in [Configuration](configuration.html#environment-variables).

### 2. Send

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

### 3. Handle errors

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

See [Errors & fallback](errors.html) for every code.

## How the provider is chosen

You never have to name the provider. It is picked in this order:

1. `sms.use("geez")`, if you called it
2. `createSms({ provider: "geez" })`
3. `provider` returned by your `config()` loader (see [Configuration](configuration.html#settings-from-a-database))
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

## Phone numbers

Write numbers however your users type them:

| Input | Accepted |
|---|---|
| `0911223344`, `0711223344` | ✅ |
| `911223344` | ✅ |
| `251911223344`, `+251911223344`, `00251911223344` | ✅ |
| `+251 911 22 33 44`, `0911-223-344` | ✅ spaces, dashes and brackets are ignored |
| `0111223344` (landline), `12345` | ❌ `invalid_recipient`, nothing is sent |

Ethio Telecom (`09…`) and Safaricom (`07…`) mobiles are supported. Each provider gets the number in the format it needs. Results always use `2519XXXXXXXX`.

## Next steps

- [Configuration](configuration.html): keys from a database, sender names, runtime switching
- [Sending](sending.html): placeholders and bulk
- [OTP](otp.html): verification codes in two calls

---
