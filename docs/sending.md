---
title: Sending
nav_order: 4
layout: default
---

## One message: `send`

```ts
await sms.send("0911223344", "Your order #1042 is ready for pickup.");
```

### Options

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

### Object form

If you prefer, pass one object:

```ts
await sms.send({ to: "0911223344", text: "Hello", sender: "MyShop", callbackUrl, provider: "iconic" });
```

### Result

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

The final result (delivered or failed) arrives later as a [delivery report](webhooks.html).

---

## Many numbers: `sendMany`

```ts
const r = await sms.sendMany(["0911223344", "0711223344", "+251922334455"], "Shop opens at 9 tomorrow.");
```

### Personalize with first and last names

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

### Options

```ts
await sms.sendMany(recipients, text, {
  sender: "MyShop",
  callbackUrl: "https://myapp.et/webhooks/sms/SECRET",
  campaign: "december-promo",   // AfroMessage campaign name
  provider: "iconic",
});
// or: sms.sendMany({ recipients, text, sender, callbackUrl, campaign, provider })
```

### Result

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

### Large lists

| Provider | One request | What `sendMany` does |
|---|---|---|
| IconicSMS | ≤ 1000 numbers | **splits automatically** into requests of 1000 and merges the results |
| GeezSMS | no documented limit | one request |
| AfroMessage | no documented limit | one request (or `/send` when there is only one number) |

For IconicSMS lists up to 10 000 that should be processed in the background, with pause and resume, use [async bulk](providers.html#iconicsms-async-bulk).

AfroMessage and GeezSMS accept the batch as a whole and do not return per-number message ids (`messageId: null`).

---

## Sender names

The sender comes from the first of these that is set:

1. `sender` passed to `send` / `sendMany`
2. the provider's own setting (`senderName` for AfroMessage, `senderId` for the others)
3. the global `sender` option or `SMS_SENDER`
4. the provider's default sender for your account

---

## Message length and Amharic

SMS has a size limit per segment. Text using only basic Latin characters (GSM-7) fits **160** characters in one segment; longer text uses segments of **153**. Any Amharic (Ge'ez) character or emoji switches the whole message to UCS-2: **70** characters, then **67** per segment. Providers charge per segment.

Check before sending:

```ts
import { countSegments } from "ethio-sms-hub";

countSegments("Hello");                 // { encoding: "gsm7", length: 5, segments: 1, perSegment: 160, remaining: 155 }
countSegments("ሰላም ".repeat(30));       // { encoding: "ucs2", length: 120, segments: 2, perSegment: 67, remaining: 14 }
```

---

## Balance

```ts
const b = await sms.balance();          // active provider
await sms.balance("geez");              // a specific one
// { provider: "geez", available: 23053.19, reserved: 0, currency: "ETB", smsUnits: 80185, raw }
```

AfroMessage has no balance API, so `balance()` throws `unsupported` for it. Use `sms.status({ balance: true })` to see every configured provider at once without errors being thrown.

---

## Validating numbers yourself

```ts
import { isValidEthiopianMobile, normalizeEthiopianPhone } from "ethio-sms-hub";

isValidEthiopianMobile("0911 22 33 44");              // true
normalizeEthiopianPhone("0911223344");                // "251911223344"
normalizeEthiopianPhone("0911223344", "e164");        // "+251911223344"
normalizeEthiopianPhone("+251911223344", "local");    // "0911223344"
normalizeEthiopianPhone("0111223344");                // throws SmsError("invalid_recipient")
```

---
