---
title: Recipes
nav_order: 9
layout: default
---

## One shared instance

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

## Express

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

## Next.js (App Router)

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

## NestJS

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

## Admin-selectable provider (settings table)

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

### Settings page data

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

## Logging every SMS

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

Then update `sms_logs` from [delivery reports](webhooks.html).

---

## Background queue (BullMQ)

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

## Templates

Keep message texts in one place:

```ts
const templates = {
  orderReady: "Hi {name}, order #{order} is ready for pickup.",
  paymentReceived: "We received {amount} ETB. Thank you, {name}!",
} as const;

await sms.send(customer.phone, templates.orderReady, { vars: { name: customer.firstName, order: 1042 } });
```

---

## Low-balance alert

```ts
setInterval(async () => {
  for (const s of await sms.status({ balance: true })) {
    if (s.balance && s.balance.available < 100) await notifyAdmins(`${s.provider} balance low: ${s.balance.available} ${s.balance.currency}`);
  }
}, 60 * 60 * 1000);
```

---

## Scripts / CLI

```ts
// scripts/send.ts → npx tsx --env-file=.env scripts/send.ts 0911223344 "Hello"
import { createSms } from "ethio-sms-hub";
const [to, text] = process.argv.slice(2);
console.log(await createSms().send(to!, text!));
```

---
