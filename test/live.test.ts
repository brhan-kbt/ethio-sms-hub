// Live checks against the real gateways. Skipped unless TEKOPIA_SMS_LIVE=1.
// Read-only by default (balance). Sending needs TEKOPIA_SMS_LIVE_TO, and costs
// money on live keys (IconicSMS test keys are free and never delivered).
//
// Put the values in .env (see .env.example), then: npm run test:live
// Variables already set in the shell take precedence over .env.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { afro, geez, iconic } from "../src";

if (existsSync(".env") && typeof (process as any).loadEnvFile === "function") {
  (process as any).loadEnvFile(".env"); // Node ≥ 20.12; does not override existing variables
}

const LIVE = process.env.TEKOPIA_SMS_LIVE === "1";
const TO = process.env.TEKOPIA_SMS_LIVE_TO;
const env = process.env;

describe.skipIf(!LIVE)("live", () => {
  // Shows the key's shape (never the key) and which documented auth style the
  // balance endpoint accepts. Read-only, free.
  it.skipIf(!env.ICONIC_SMS_TOKEN)("iconic auth diagnostics", async () => {
    const raw = env.ICONIC_SMS_TOKEN!;
    const key = raw.trim();
    console.log("iconic key shape:", {
      length: key.length,
      prefix: key.slice(0, 18),
      last4: key.slice(-4), // same as the masked value admin screens show

      hasSurroundingSpaces: raw !== key,
      hasQuotes: /^["']|["']$/.test(key),
      hasInnerWhitespace: /\s/.test(key),
      looksMasked: /[•*]/.test(key),
    });
    const base = (env.ICONIC_SMS_BASE_URL || "https://api.iconicsms.et").replace(/\/+$/, "");
    const variants: Array<[string, string, Record<string, string>]> = [
      ["X-IconicSMS-Key header", `${base}/api/v1/balance`, { "X-IconicSMS-Key": key }],
      ["X-API-Key header", `${base}/api/v1/balance`, { "X-API-Key": key }],
      ["Authorization: Bearer", `${base}/api/v1/balance`, { Authorization: `Bearer ${key}` }],
      ["token query", `${base}/api/v1/balance?token=${encodeURIComponent(key)}`, {}],
    ];
    for (const [label, url, headers] of variants) {
      const res = await fetch(url, { headers: { Accept: "application/json", ...headers } });
      const body: any = await res.json().catch(() => null);
      console.log(
        `  ${label.padEnd(24)} → HTTP ${res.status}`,
        body?.success ? `ok, available=${body.data?.available_balance}` : JSON.stringify({ error: body?.error, request_id: body?.meta?.request_id }),
      );
    }
  });

  it.skipIf(!env.ICONIC_SMS_TOKEN)("iconic balance", async () => {
    const b = await iconic({ apiKey: env.ICONIC_SMS_TOKEN!, baseUrl: env.ICONIC_SMS_BASE_URL }).getBalance();
    expect(b.available).not.toBeNull();
    console.log("iconic balance:", b.available, b.currency);
  });

  // No SMS: verifies a made-up code. A readable "invalid" answer proves the key
  // is accepted; invalid_credentials means it is not.
  it.skipIf(!env.AFRO_API_KEY)("afro auth check (no SMS)", async () => {
    const r = await afro({ apiKey: env.AFRO_API_KEY! }).verifyNativeOtp("0911223344", "tekopia-live-check", "000000");
    console.log("afro verify answer:", JSON.stringify(r));
    expect(r.valid).toBe(false);
  });

  it.skipIf(!env.GEEZSMS_API_KEY)("geez balance", async () => {
    const b = await geez({ apiKey: env.GEEZSMS_API_KEY! }).getBalance();
    console.log("geez balance raw:", JSON.stringify(b.raw));
  });

  it.skipIf(!env.ICONIC_SMS_TOKEN || !TO)("iconic send", async () => {
    const r = await iconic({ apiKey: env.ICONIC_SMS_TOKEN!, senderId: env.ICONIC_SMS_SENDER_ID }).send({
      to: TO!,
      text: "ethio-sms-hub live test",
    });
    expect(r.messageId).toBeTruthy();
  });

  it.skipIf(!env.GEEZSMS_API_KEY || !TO)("geez send", async () => {
    const r = await geez({ apiKey: env.GEEZSMS_API_KEY!, senderId: env.GEEZSMS_SENDER_ID }).send({
      to: TO!,
      text: "ethio-sms-hub live test",
    });
    console.log("geez send raw:", JSON.stringify(r.raw));
  });

  it.skipIf(!env.AFRO_API_KEY || !TO)("afro send", async () => {
    const r = await afro({
      apiKey: env.AFRO_API_KEY!,
      identifierId: env.AFRO_IDENTIFIER_ID,
      senderName: env.AFRO_SENDER_NAME,
    }).send({ to: TO!, text: "ethio-sms-hub live test" });
    console.log("afro send raw:", JSON.stringify(r.raw));
  });
});
