---
title: Configuration
nav_order: 3
layout: default
---

`createSms()` combines settings from three places. **Later layers win**:

```
1. environment variables        (lowest)
2. options passed to createSms()
3. your config() loader         (highest)
```

Blank values (`""`, `null`, `undefined`) never overwrite a value from an earlier layer. An empty field in an admin form therefore does not erase a key that is set in `.env`.

Settings are read **when you send** (unless you set `cacheMs`), so changes take effect without a restart.

---

## Environment variables

Set only what you need. Several names are accepted for each setting, so existing `.env` files usually work unchanged.

### General

| Setting | Variable(s) | Example |
|---|---|---|
| Active provider | `SMS_PROVIDER`, `SMS_MODE` | `iconic`, `GeezSMS`, `afro`, `3` |
| Fallback providers | `SMS_FALLBACK` | `geez,afro` |
| Default sender (all providers) | `SMS_SENDER` | `MyShop` |
| OTP secret | `SMS_OTP_SECRET` | 32+ random characters |

### AfroMessage

| Setting | Variable(s) |
|---|---|
| API token **(required)** | `AFRO_API_KEY`, `AFROMESSAGE_API_KEY`, `AFRO_SMS_TOKEN`, `AFRO_TOKEN` |
| Identifier id | `AFRO_IDENTIFIER_ID`, `AFROMESSAGE_IDENTIFIER_ID` |
| Sender name | `AFRO_SENDER_NAME`, `AFROMESSAGE_SENDER_NAME` |
| Status callback URL | `AFRO_CALLBACK_URL` |
| Base URL | `AFRO_BASE_URL` |

### GeezSMS

| Setting | Variable(s) |
|---|---|
| API token **(required)** | `GEEZSMS_API_KEY`, `GEEZ_SMS_TOKEN`, `GEEZSMS_TOKEN`, `GEEZ_API_KEY` |
| Short code id | `GEEZSMS_SENDER_ID`, `GEEZ_SMS_SHORTCODE_ID`, `GEEZSMS_SHORTCODE_ID` |
| Base URL | `GEEZSMS_BASE_URL`, `GEEZ_SMS_BASE_URL` |

The GeezSMS token can also be the full URL copied from the dashboard (`…?token=XXXX`). The token is extracted for you.

### IconicSMS

| Setting | Variable(s) |
|---|---|
| API key **(required)** | `ICONIC_SMS_TOKEN`, `ICONICSMS_API_KEY`, `ICONIC_API_KEY`, `ICONIC_SMS_API_KEY` |
| Sender id | `ICONIC_SMS_SENDER_ID`, `ICONICSMS_SENDER_ID` |
| Base URL | `ICONIC_SMS_BASE_URL`, `ICONICSMS_BASE_URL` |

### Example `.env` with all three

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

### Not using process.env

```ts
createSms({ env: false });                       // ignore the environment completely
createSms({ env: { ICONIC_SMS_TOKEN: "..." } }); // use this object instead of process.env
```

---

## Options in code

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

### Shorthand for one provider

```ts
const sms = createSms({ provider: "geez", apiKey: "xxxx", sender: "529" });
```

`apiKey` needs `provider` so it knows which gateway the key belongs to.

### Provider settings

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

## Settings from a database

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

### Caching

The loader runs **once per operation** (`send`, `sendMany`, `balance`, `status`), however many requests that operation makes. If it reads a database and you send a lot, cache the result; parallel sends then share one load:

```ts
const sms = createSms({ config: loadSettings, cacheMs: 60_000 }); // reload at most once a minute

// after an admin saves new settings:
sms.refresh(); // the next call reloads immediately
```

### Only the provider is dynamic

```ts
createSms({ provider: () => db.settings.get("sms_provider") });
```

---

## Switching at runtime

```ts
sms.use("geez");     // everything goes through GeezSMS from now on (this process)
sms.use(null);       // back to the normal settings

await sms.send(phone, text, { provider: "afro" }); // only this message
await sms.active();  // "iconic": the provider the next send will use
```

`use()` takes priority over every other setting. It is useful in tests, scripts and for temporary switches.

---

## HTTP options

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

Retries happen **only** when the connection never opened (DNS failure, connection refused, connect timeout). In that case the gateway never saw the request, so retrying cannot send a message twice. A timeout after the request was sent is **not** retried. See [Errors & fallback](errors.html).

Keys and OTP codes are removed from URLs in `onHttp`, from error messages and from `raw`.

Base URLs must use `https://`; `http://` is refused (except `localhost`, for test servers) so a key is never sent unencrypted.

---

## All options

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
| `otp` | object | | See [OTP](otp.html#otp-options) |
| `hooks` | object | | `onSent`, `onBulkSent`, `onError`, `onFallback`; see [Errors](errors.html#hooks) |

---
