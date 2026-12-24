import { describe, expect, it, vi } from "vitest";
import { createSms, iconic, MemoryOtpStore, OtpManager, verifyWebhookSecret } from "../src";
import { mockFetch } from "./helpers";

const SECRET = "s".repeat(32);
const iconicOk = {
  status: 202,
  body: { success: true, data: { message: { id: "ic-1", to: "+251911223344", status: "queued" } } },
};

describe("performance: settings are loaded once per operation", () => {
  it("send() calls config() once", async () => {
    const config = vi.fn(async () => ({ iconic: { apiKey: "k" } }));
    const sms = createSms({ env: false, config, http: { fetch: mockFetch(iconicOk).fetch } });
    await sms.send("0911223344", "x");
    expect(config).toHaveBeenCalledTimes(1);
  });

  it("sendMany() with several IconicSMS chunks calls config() once", async () => {
    const part = { status: 202, body: { success: true, data: { messages: [], rejected: [] } } };
    const m = mockFetch(part);
    const config = vi.fn(async () => ({ iconic: { apiKey: "k" } }));
    const sms = createSms({ env: false, config, http: { fetch: m.fetch } });
    await sms.sendMany(Array.from({ length: 2500 }, () => "0911223344"), "x");
    expect(m.calls).toHaveLength(3);
    expect(config).toHaveBeenCalledTimes(1);
  });

  it("status({ balance }) calls config() once", async () => {
    const config = vi.fn(async () => ({ iconic: { apiKey: "k" }, geez: { apiKey: "g" } }));
    const m = mockFetch({ body: { success: true, error: false, data: { balance: "1" } } });
    const sms = createSms({ env: false, config, http: { fetch: m.fetch } });
    await sms.status({ balance: true });
    expect(config).toHaveBeenCalledTimes(1);
  });

  it("with cacheMs, parallel sends share one config() load", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const config = vi.fn(async () => {
      await gate;
      return { iconic: { apiKey: "k" } };
    });
    const sms = createSms({ env: false, config, cacheMs: 60_000, http: { fetch: mockFetch(iconicOk).fetch } });
    const sends = Array.from({ length: 20 }, () => sms.send("0911223344", "x"));
    release();
    await Promise.all(sends);
    expect(config).toHaveBeenCalledTimes(1);
  });

  it("a failed load is not cached", async () => {
    let fail = true;
    const config = vi.fn(async () => {
      if (fail) throw new Error("db down");
      return { iconic: { apiKey: "k" } };
    });
    const sms = createSms({ env: false, config, cacheMs: 60_000 });
    await expect(sms.active()).rejects.toMatchObject({ code: "not_configured" });
    fail = false;
    expect(await sms.active()).toBe("iconic");
  });
});

describe("security: OTP", () => {
  function manager(maxAttempts = 3) {
    const store = new MemoryOtpStore();
    return new OtpManager({ store, secret: SECRET, maxAttempts, deliver: async () => undefined });
  }

  it("parallel guesses cannot exceed maxAttempts (brute-force race)", async () => {
    const otp = manager(3);
    const { code } = await otp.generate("0911223344", "login");
    const wrong = code === "000000" ? "111111" : "000000";
    // 9 wrong guesses and the right one last, all at once.
    const guesses = [...Array.from({ length: 9 }, () => wrong), code];
    const results = await Promise.all(guesses.map((g) => otp.verify("0911223344", "login", g)));
    expect(results.filter((r) => r.valid)).toHaveLength(0);
    expect(results.filter((r) => !r.valid && r.reason === "invalid_code")).toHaveLength(2);
  });

  it("a correct code is accepted only once, even in parallel", async () => {
    const otp = manager(5);
    const { code } = await otp.generate("0911223344", "login");
    const results = await Promise.all([1, 2, 3].map(() => otp.verify("0911223344", "login", code)));
    expect(results.filter((r) => r.valid)).toHaveLength(1);
  });

  it("very long input is not hashed in full", async () => {
    const otp = manager();
    await otp.generate("0911223344", "login");
    expect(await otp.verify("0911223344", "login", "9".repeat(1_000_000))).toMatchObject({ valid: false });
  });

  it("sms.otp has a 60 s cooldown by default (limits SMS pumping)", async () => {
    const sms = createSms({ env: { ICONIC_SMS_TOKEN: "k" }, http: { fetch: mockFetch(iconicOk).fetch } });
    await sms.otp.send("0911223344", "login");
    await expect(sms.otp.send("0911223344", "login")).rejects.toMatchObject({ code: "cooldown" });
  });

  it("cooldown can be turned off", async () => {
    const sms = createSms({ env: { ICONIC_SMS_TOKEN: "k" }, otp: { cooldownSeconds: 0 }, http: { fetch: mockFetch(iconicOk).fetch } });
    await sms.otp.send("0911223344", "login");
    await expect(sms.otp.send("0911223344", "login")).resolves.toBeTruthy();
  });

  it("memory store prunes itself and stays bounded", async () => {
    const store = new MemoryOtpStore();
    const old = new Date(Date.now() - 3600_000);
    for (let i = 0; i < 250; i++) {
      await store.create({
        id: `id${i}`, phone: `25191100${String(i).padStart(4, "0")}`, purpose: "p", codeHash: "h",
        attempts: 0, maxAttempts: 5, expiresAt: old, createdAt: old, usedAt: null,
      });
    }
    expect((store as any).records.size).toBeLessThan(100);
  });
});

describe("security: transport and webhooks", () => {
  it("refuses a plain-http base URL (key would travel unencrypted)", async () => {
    const m = mockFetch(iconicOk);
    const p = iconic({ apiKey: "k", baseUrl: "http://api.iconicsms.et" }, { fetch: m.fetch });
    await expect(p.send({ to: "0911223344", text: "x" })).rejects.toMatchObject({ code: "not_configured" });
    expect(m.calls).toHaveLength(0);
  });

  it("allows http to localhost (test servers)", async () => {
    const m = mockFetch(iconicOk);
    await iconic({ apiKey: "k", baseUrl: "http://localhost:4010" }, { fetch: m.fetch }).send({ to: "0911223344", text: "x" });
    expect(m.calls).toHaveLength(1);
  });

  it("removes an echoed API key from raw", async () => {
    const KEY = "iconicsms_live_sk_echoed_secret";
    const m = mockFetch({ status: 202, body: { ...iconicOk.body, debug: { token: KEY } } });
    const r = await iconic({ apiKey: KEY }, { fetch: m.fetch }).send({ to: "0911223344", text: "x" });
    expect(JSON.stringify(r.raw)).not.toContain(KEY);
  });

  it("a __proto__ key in a response does not change object prototypes", async () => {
    const m = mockFetch({ status: 202, raw: '{"success":true,"data":{"message":{"id":"1"}},"__proto__":{"polluted":true}}' });
    const r = await iconic({ apiKey: "k" }, { fetch: m.fetch }).send({ to: "0911223344", text: "x" });
    expect(({} as any).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(r.raw)).toBe(Object.prototype);
  });

  it("verifyWebhookSecret handles different lengths", () => {
    expect(verifyWebhookSecret("abc", "abcdef")).toBe(false);
    expect(verifyWebhookSecret("abcdef", "abcdef")).toBe(true);
    expect(verifyWebhookSecret("", "")).toBe(false);
  });
});

describe("robustness: bulk results fall back to array position when `index` is missing", () => {
  it("maps rows to their recipient by position when the provider omits `index`", async () => {
    const m = mockFetch({
      status: 202,
      body: {
        success: true,
        data: {
          batch_id: "b1",
          // No `index` on any row — must fall back to the array position.
          messages: [{ message_id: "m0" }, { message_id: "m1" }],
          rejected: [{ error_code: "invalid_recipient", message: "bad" }],
        },
      },
    });
    const result = await iconic({ apiKey: "k" }, { fetch: m.fetch }).sendBulk({
      recipients: ["0911000000", "0911000001", "0911000002"],
      text: "x",
    });
    expect(result.accepted).toEqual([
      { index: 0, to: "251911000000", messageId: "m0" },
      { index: 1, to: "251911000001", messageId: "m1" },
    ]);
    expect(result.rejected).toEqual([
      { index: 0, to: "251911000000", code: "invalid_recipient", reason: "bad" },
    ]);
  });
});
