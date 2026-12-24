import { describe, expect, it, vi } from "vitest";
import { createSms, fillVars, normalizeProviderName, settingsFromEnv, MemoryOtpStore } from "../src";
import { fast, mockFetch } from "./helpers";

const iconicOk = {
  status: 202,
  body: { success: true, data: { message: { id: "ic-1", to: "+251911223344", status: "queued" } }, meta: { request_id: "r" } },
};
const geezOk = { body: { error: false, msg: "SMS has been sent successfully.", data: { api_log_id: 77 } } };
const afroOk = { body: { acknowledge: "success", response: { message_id: "af-1", to: "+251911223344", status: "Send is in progress..." } } };

const ENV = { ICONIC_SMS_TOKEN: "iconicsms_live_sk_test_key_1234" };

describe("normalizeProviderName", () => {
  it("accepts names, aliases and numbers", () => {
    expect(normalizeProviderName("AfroSMS")).toBe("afro");
    expect(normalizeProviderName("afromessage")).toBe("afro");
    expect(normalizeProviderName("GEEZ")).toBe("geez");
    expect(normalizeProviderName("Iconic-SMS")).toBe("iconic");
    expect(normalizeProviderName(3)).toBe("iconic");
    expect(normalizeProviderName("twilio")).toBeNull();
    expect(normalizeProviderName(undefined)).toBeNull();
  });
});

describe("settingsFromEnv", () => {
  it("reads the common variable names", () => {
    const s = settingsFromEnv({
      SMS_PROVIDER: "geez",
      GEEZ_SMS_TOKEN: "g",
      GEEZ_SMS_SHORTCODE_ID: "529",
      AFROMESSAGE_API_KEY: "a",
      ICONICSMS_API_KEY: "i",
      SMS_FALLBACK: "iconic,afro",
    });
    expect(s.provider).toBe("geez");
    expect(s.geez).toMatchObject({ apiKey: "g", senderId: "529" });
    expect(s.afro?.apiKey).toBe("a");
    expect(s.iconic?.apiKey).toBe("i");
    expect(s.fallback).toBe("iconic,afro");
  });
});

describe("fillVars", () => {
  it("fills known placeholders and keeps unknown ones", () => {
    expect(fillVars("Hi {name}, {x}", { name: "Abebe" })).toBe("Hi Abebe, {x}");
    expect(fillVars("plain")).toBe("plain");
  });
});

describe("createSms", () => {
  it("works with only an env key and picks that provider", async () => {
    const m = mockFetch(iconicOk);
    const sms = createSms({ env: ENV, http: { fetch: m.fetch } });
    const r = await sms.send("0911223344", "Hello");
    expect(r.provider).toBe("iconic");
    expect(m.calls[0]!.url.host).toBe("api.iconicsms.et");
    expect(await sms.active()).toBe("iconic");
  });

  it("supports the { provider, apiKey } shorthand with aliases", async () => {
    const m = mockFetch(geezOk);
    const sms = createSms({ provider: "GeezSMS", apiKey: "tok", sender: "529", env: false, http: { fetch: m.fetch } });
    await sms.send("0911223344", "Hi");
    expect(m.calls[0]!.form?.get("token")).toBe("tok");
    expect(m.calls[0]!.form?.get("shortcode_id")).toBe("529");
  });

  it("rejects apiKey without provider", async () => {
    const sms = createSms({ apiKey: "x", env: false });
    await expect(sms.send("0911223344", "x")).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("explains what to set when nothing is configured", async () => {
    const sms = createSms({ env: false });
    await expect(sms.send("0911223344", "x")).rejects.toThrow(/ICONIC_SMS_TOKEN/);
  });

  it("throws for an unknown provider name", async () => {
    const sms = createSms({ provider: "twilio", env: ENV });
    await expect(sms.send("0911223344", "x")).rejects.toThrow(/Unknown SMS provider/);
  });

  it("maps the global sender to senderName (afro) and senderId (others)", async () => {
    const m = mockFetch(afroOk);
    const sms = createSms({ afro: { apiKey: "a" }, sender: "MyShop", env: false, http: { fetch: m.fetch } });
    await sms.send("0911223344", "x");
    expect(m.calls[0]!.json.sender).toBe("MyShop");
  });

  it("fills {vars} and accepts a message object", async () => {
    const m = mockFetch(iconicOk);
    const sms = createSms({ env: ENV, http: { fetch: m.fetch } });
    await sms.send("0911223344", "Hi {name}", { vars: { name: "Sara" } });
    expect(m.calls[0]!.form?.get("msg")).toBe("Hi Sara");
    await sms.send({ to: "0911223344", text: "Obj", sender: "S1" });
    expect(m.calls[1]!.form?.get("msg")).toBe("Obj");
    expect(m.calls[1]!.form?.get("shortcode_id")).toBe("S1");
  });

  it("refuses empty text", async () => {
    const sms = createSms({ env: ENV });
    await expect(sms.send("0911223344", "")).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("reloads config() on every call, so settings can change at runtime", async () => {
    const m = mockFetch(iconicOk, geezOk);
    let settings: any = { provider: "iconic", iconic: { apiKey: "i" }, geez: { apiKey: "g" } };
    const config = vi.fn(async () => settings);
    const sms = createSms({ env: false, config, http: { fetch: m.fetch } });
    expect((await sms.send("0911223344", "a")).provider).toBe("iconic");
    settings = { ...settings, provider: "2" };
    expect((await sms.send("0911223344", "b")).provider).toBe("geez");
  });

  it("config() wins over options, options over env; blank values never overwrite", async () => {
    const m = mockFetch(iconicOk);
    const sms = createSms({
      env: { ICONIC_SMS_TOKEN: "env-key", ICONIC_SMS_SENDER_ID: "ENV" },
      iconic: { apiKey: "opt-key", senderId: "" },
      config: () => ({ iconic: { apiKey: "db-key" } }),
      http: { fetch: m.fetch },
    });
    await sms.send("0911223344", "x");
    expect(m.calls[0]!.form?.get("token")).toBe("db-key");
    expect(m.calls[0]!.form?.get("shortcode_id")).toBe("ENV");
  });

  it("caches settings with cacheMs until refresh()", async () => {
    const config = vi.fn(() => ({ iconic: { apiKey: "i" } }));
    const sms = createSms({ env: false, config, cacheMs: 60_000 });
    await sms.active();
    await sms.active();
    expect(config).toHaveBeenCalledTimes(1);
    sms.refresh();
    await sms.active();
    expect(config).toHaveBeenCalledTimes(2);
  });

  it("wraps a failing config() loader", async () => {
    const sms = createSms({ env: false, config: () => Promise.reject(new Error("db down")) });
    await expect(sms.active()).rejects.toMatchObject({ code: "not_configured" });
  });

  it("provider as a function is read on every send", async () => {
    let p = "iconic";
    const sms = createSms({ env: { ...ENV, GEEZSMS_API_KEY: "g" }, provider: () => p });
    expect(await sms.active()).toBe("iconic");
    p = "geez";
    expect(await sms.active()).toBe("geez");
  });

  it("use() overrides everything, use(null) undoes it", async () => {
    const sms = createSms({ env: { ...ENV, GEEZSMS_API_KEY: "g", SMS_PROVIDER: "iconic" } });
    expect(await sms.use("geez").active()).toBe("geez");
    expect(await sms.use(null).active()).toBe("iconic");
  });

  it("disables a provider with false", async () => {
    const sms = createSms({ env: { ...ENV, GEEZSMS_API_KEY: "g" }, iconic: false });
    expect(await sms.active()).toBe("geez");
  });

  it("send({ provider }) uses that provider once", async () => {
    const m = mockFetch(geezOk);
    const sms = createSms({ env: { ...ENV, GEEZSMS_API_KEY: "g" }, http: { fetch: m.fetch } });
    const r = await sms.send("0911223344", "x", { provider: "geez" });
    expect(r.provider).toBe("geez");
  });

  it("falls back on a safe failure", async () => {
    const onFallback = vi.fn();
    const m = mockFetch({ status: 402, body: { success: false, error: { code: "insufficient_balance", message: "low" } } }, geezOk);
    const sms = createSms({
      env: { ...ENV, GEEZSMS_API_KEY: "g", SMS_PROVIDER: "iconic", SMS_FALLBACK: "geez" },
      http: { fetch: m.fetch, ...fast },
      hooks: { onFallback },
    });
    const r = await sms.send("0911223344", "x");
    expect(r.provider).toBe("geez");
    expect(onFallback).toHaveBeenCalledWith(expect.objectContaining({ from: "iconic", to: "geez" }));
  });

  it("never falls back when delivery is uncertain (no duplicate SMS)", async () => {
    const m = mockFetch({ status: 500, raw: "oops" }, geezOk);
    const sms = createSms({
      env: { ...ENV, GEEZSMS_API_KEY: "g", SMS_PROVIDER: "iconic" },
      fallback: ["geez"],
      http: { fetch: m.fetch, ...fast },
    });
    await expect(sms.send("0911223344", "x")).rejects.toMatchObject({ deliveryUncertain: true });
    expect(m.calls).toHaveLength(1);
  });

  it("sendMany splits IconicSMS lists over 1000 and merges results", async () => {
    const part = (n: number, id: string) => ({
      status: 202,
      body: {
        success: true,
        data: {
          batch_id: id,
          estimated_cost: "1.0",
          currency: "ETB",
          messages: Array.from({ length: n }, (_, i) => ({ index: i, phone_number: "+251911223344", message_id: `${id}-${i}` })),
          rejected: [],
        },
      },
    });
    const m = mockFetch(part(1000, "b1"), part(500, "b2"));
    const sms = createSms({ env: ENV, http: { fetch: m.fetch } });
    const r = await sms.sendMany(Array.from({ length: 1500 }, () => "0911223344"), "Hello");
    expect(m.calls).toHaveLength(2);
    expect(m.calls[1]!.json.contacts).toHaveLength(500);
    expect(r.accepted).toHaveLength(1500);
    expect(r.accepted[1200]!.index).toBe(1200);
    expect(r.cost).toBe(2);
  });

  it("sendMany validates input", async () => {
    const sms = createSms({ env: ENV });
    await expect(sms.sendMany([], "x")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(sms.sendMany(["0911223344"], "")).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("balance() and status()", async () => {
    const m = mockFetch({ body: { success: true, data: { balance: "1445.00", reserved: "0", currency: "ETB" } } });
    const sms = createSms({ env: ENV, http: { fetch: m.fetch } });
    const b = await sms.balance();
    expect(b.provider).toBe("iconic");
    const s = await sms.status({ balance: true });
    expect(s.map((x) => [x.provider, x.configured, x.active])).toEqual([
      ["afro", false, false],
      ["geez", false, false],
      ["iconic", true, true],
    ]);
    expect(s[2]!.balance?.provider).toBe("iconic");
  });

  it("balance() on afro is unsupported", async () => {
    const sms = createSms({ env: false, afro: { apiKey: "a" } });
    await expect(sms.balance()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("status() records balance errors instead of throwing", async () => {
    const m = mockFetch({ status: 401, body: { success: false, error: { code: "invalid_api_key", message: "bad" } } });
    const sms = createSms({ env: ENV, http: { fetch: m.fetch } });
    const s = await sms.status({ balance: true });
    expect(s[2]!.balanceError).toBeTruthy();
  });

  it("provider(name) gives the typed provider object", () => {
    const sms = createSms({ env: ENV });
    expect(sms.provider("IconicSMS").name).toBe("iconic");
    expect(typeof sms.provider("iconic").sendBulkAsync).toBe("function");
  });
});

describe("createSms OTP", () => {
  it("sends a code through the active provider and verifies it", async () => {
    const m = mockFetch(iconicOk);
    const sms = createSms({ env: ENV, http: { fetch: m.fetch }, otp: { length: 4, message: "Code {code} ({minutes} min)" } });
    const issued = await sms.otp.send("0911223344", "login");
    expect(issued.purpose).toBe("login");
    const text = m.calls[0]!.form!.get("msg")!;
    const code = /Code (\d{4}) \(5 min\)/.exec(text)![1]!;
    expect(await sms.otp.verify("0911223344", "0000" === code ? "1111" : "0000", "login")).toMatchObject({ valid: false });
    expect(await sms.otp.verify("+251911223344", code, "login")).toMatchObject({ valid: true });
  });

  it("needs a secret with a custom store", () => {
    const sms = createSms({ env: ENV, otp: { store: new MemoryOtpStore() } });
    expect(() => sms.otp.generate("0911223344")).toThrow(/SMS_OTP_SECRET/);
  });

  it("uses SMS_OTP_SECRET from env with a custom store", async () => {
    const sms = createSms({ env: { ...ENV, SMS_OTP_SECRET: "x".repeat(32) }, otp: { store: new MemoryOtpStore() } });
    const g = await sms.otp.generate("0911223344");
    expect(g.code).toMatch(/^\d{6}$/);
  });
});

describe("parseWebhook", () => {
  const sms = createSms({ env: false });
  it("detects IconicSMS", () => {
    const r = sms.parseWebhook({ type: "message.delivered", data: { object: "message", id: "m1", status: "delivered" } });
    expect(r).toMatchObject({ provider: "iconic", messageId: "m1", status: "delivered" });
  });
  it("detects GeezSMS", () => {
    const r = sms.parseWebhook({ message_status: "success", api_log_id: 5, phone: "251911223344" });
    expect(r).toMatchObject({ provider: "geez", messageId: "5", status: "sent" });
  });
  it("falls back to AfroMessage", () => {
    expect(sms.parseWebhook({ message_id: "a1", status: "Delivered" })).toMatchObject({ provider: "afro", messageId: "a1" });
  });
  it("honours an explicit provider and JSON strings", () => {
    expect(sms.parseWebhook(JSON.stringify({ api_log_id: 9, message_status: "failed" }), "geez")).toMatchObject({
      provider: "geez",
      status: "failed",
    });
  });
});
