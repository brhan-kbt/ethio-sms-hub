---
title: Testing & Troubleshooting
nav_order: 11
layout: default
---

## Testing your app without sending SMS

### Option 1: a fake `fetch`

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

### Option 2: mock the module

```ts
// vitest
vi.mock("./lib/sms", () => ({
  sms: {
    send: vi.fn().mockResolvedValue({ provider: "iconic", messageId: "test", to: "251911223344", status: "queued", raw: {} }),
    otp: { send: vi.fn(), verify: vi.fn().mockResolvedValue({ valid: true }) },
  },
}));
```

### Option 3: an IconicSMS test key

Keys starting with `iconicsms_test_sk_` are accepted by IconicSMS but never delivered and never charged.

### Testing OTP

Use `otp.generate` to get the code in a test, then `otp.verify`:

```ts
const { code } = await sms.otp.generate("0911223344", "login");
expect(await sms.otp.verify("0911223344", code, "login")).toMatchObject({ valid: true });
```

---

## Live checks for this package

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

## Troubleshooting

### `not_configured: No SMS provider is configured`

No API key was found. Check that:

- the variable name is one of those in [Configuration](configuration.html#environment-variables);
- the `.env` file is actually loaded (Node does not load it by itself: use `node --env-file=.env`, `dotenv`, or your framework);
- the value is not empty and not wrapped in extra quotes.

`await sms.status()` shows which providers are configured.

### `invalid_credentials` but the key works somewhere else

- **IconicSMS keys can be restricted to IP addresses.** A key allowed on one server is rejected from your laptop or a new server. Add the IP in the IconicSMS dashboard, or create a key for this machine.
- Check for copy mistakes: missing characters, a key from a different account, or a masked key (`…****`) copied from the dashboard.
- GeezSMS: if you pasted the dashboard URL, make sure it is complete (`…?token=…`).

### `network: Could not reach api.… (UND_ERR_CONNECT_TIMEOUT)`

The server could not connect to the gateway. It is retried automatically (`http.connectRetries`). If it keeps failing:

- check firewall and outbound HTTPS rules on the server;
- check DNS (`nslookup api.iconicsms.et`);
- behind a proxy, pass a proxy-aware `http.fetch`.

### `timeout`

The gateway took longer than `http.timeoutMs` to answer. The message **may** have been sent (`deliveryUncertain`). Don't resend automatically; see [Errors](errors.html#deliveryuncertain-avoid-double-sms).

### `invalid_recipient` before anything is sent

The number is not an Ethiopian mobile (`09…` / `07…`). Landlines (`011…`) and foreign numbers are rejected by the package itself.

### `invalid_sender`

The sender name or short code is not approved for your account. Remove `sender` to use the account default, or ask the provider to approve it.

### Amharic messages cost more than expected

Amharic text uses UCS-2: 70 characters per SMS, then 67 per part. Check with `countSegments(text)`.

### OTP codes stop working after a restart

You are using the in-memory store, or no fixed secret. Use a database store **and** `SMS_OTP_SECRET`. See [OTP → Storage](otp.html#storage).

### Settings changes in the admin page are ignored

- With `cacheMs`, call `sms.refresh()` after saving.
- Check whether `sms.use(...)` was called somewhere: it overrides every other setting.
- `provider` passed to `createSms` overrides the provider returned by `config()`. Remove it if the provider should come from the database.

### PowerShell: `VAR=value command` does not work

That is bash syntax. In PowerShell use `$env:SMS_PROVIDER = "geez"; npm start`, or put the values in `.env`.

### `ERR_REQUIRE_ESM` / import problems

The package ships both ESM and CommonJS. `import { createSms } from "ethio-sms-hub"` and `const { createSms } = require("ethio-sms-hub")` both work. Use Node 18.17+.

### Edge runtimes

The package uses `node:crypto` and is meant for Node.js. On Next.js, use `export const runtime = "nodejs"`.

---
