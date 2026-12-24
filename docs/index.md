---
title: Introduction
nav_order: 1
layout: default
---

# ethio-sms-hub

[![npm](https://img.shields.io/npm/v/ethio-sms-hub.svg)](https://www.npmjs.com/package/ethio-sms-hub)
[![license](https://img.shields.io/badge/license-MIT-green.svg)](license.html)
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
