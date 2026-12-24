---
title: Delivery Reports
nav_order: 6
layout: default
---

`send` tells you the gateway **accepted** the message (`queued` / `sent`). Whether it reached the phone arrives later, when the gateway calls a URL in your app.

| Provider | How the URL is set | Format |
|---|---|---|
| IconicSMS | in the IconicSMS dashboard (webhooks) | JSON `{ type: "message.delivered", data: { object: "message", id, status, … } }` |
| GeezSMS | `callbackUrl` on each send | `{ message_status, api_log_id, phone, … }` |
| AfroMessage | `callbackUrl` on each send, or `AFRO_CALLBACK_URL` | not documented; read as well as possible |

## Parse any provider with one call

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

## Securing the URL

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

## Full example (Express)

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

## Out-of-order reports

Reports can arrive late or twice. `shouldReplaceStatus(current, next)` returns `true` only if `next` moves the message forward. For example, a late `sent` never overwrites `delivered`.

```ts
import { isFinalStatus, shouldReplaceStatus } from "ethio-sms-hub";

shouldReplaceStatus("delivered", "sent");   // false
shouldReplaceStatus("queued", "delivered"); // true
isFinalStatus("failed");                    // true: no more reports expected
```

## Status meanings

| `status` | Meaning |
|---|---|
| `queued` | accepted by the gateway, not yet handed to the operator |
| `sent` | handed to the operator (GeezSMS `success` maps here, because it does not confirm delivery) |
| `delivered` | the phone received it |
| `undelivered` | the operator could not deliver it (phone off too long, invalid number, …) |
| `failed` | the gateway could not send it |
| `expired` | gave up after the validity period |
| `unknown` | status text not recognized; see `providerStatus` and `raw` |

## Provider-specific parsers

`parseIconicWebhook`, `parseGeezCallback` and `parseAfroCallback` are exported too, if you prefer to call one directly.

---
