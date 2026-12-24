import { describe, expect, it, vi } from "vitest";
import { MemoryOtpStore, OtpError, OtpManager } from "../src";

const SECRET = "a-very-long-test-secret-123";

function setup(opts: Partial<ConstructorParameters<typeof OtpManager>[0]> = {}) {
  let now = new Date("2026-12-23T10:00:00Z");
  const store = new MemoryOtpStore();
  const deliver = vi.fn(async (_to: string, _text: string) => {});
  const otp = new OtpManager({ store, secret: SECRET, deliver, now: () => now, ...opts });
  return { otp, store, deliver, advance: (s: number) => (now = new Date(now.getTime() + s * 1000)) };
}

const codeFrom = (text: string) => text.match(/\d{4,8}/)![0];

describe("OtpManager", () => {
  it("sends a 6-digit code and verifies it once", async () => {
    const { otp, deliver } = setup();
    const issued = await otp.send("0911223344", "login");
    expect(issued.phone).toBe("251911223344");
    expect((issued as any).code).toBeUndefined();

    const [to, text] = deliver.mock.calls[0]!;
    expect(to).toBe("251911223344");
    const code = codeFrom(text);
    expect(code).toHaveLength(6);

    expect((await otp.verify("+251911223344", "login", code)).valid).toBe(true);
    expect(await otp.verify("0911223344", "login", code)).toMatchObject({ valid: false, reason: "not_found" });
  });

  it("stores only a hash", async () => {
    const { otp, store } = setup();
    const { code } = await otp.generate("0911223344", "login");
    const rec = await store.findLatest("251911223344", "login");
    expect(rec!.codeHash).not.toContain(code);
    expect(rec!.codeHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("purpose and phone are separate", async () => {
    const { otp } = setup();
    const { code } = await otp.generate("0911223344", "login");
    expect((await otp.verify("0911223344", "password_reset", code)).valid).toBe(false);
    expect((await otp.verify("0911223345", "login", code)).valid).toBe(false);
  });

  it("expires", async () => {
    const { otp, advance } = setup({ ttlSeconds: 60 });
    const { code } = await otp.generate("0911223344", "login");
    advance(61);
    expect(await otp.verify("0911223344", "login", code)).toMatchObject({ valid: false, reason: "expired" });
  });

  it("locks after max attempts", async () => {
    const { otp } = setup({ maxAttempts: 3 });
    const { code } = await otp.generate("0911223344", "login");
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await otp.verify("0911223344", "login", wrong)).toMatchObject({ reason: "invalid_code", attemptsLeft: 2 });
    expect(await otp.verify("0911223344", "login", wrong)).toMatchObject({ reason: "invalid_code", attemptsLeft: 1 });
    expect(await otp.verify("0911223344", "login", wrong)).toMatchObject({ reason: "too_many_attempts" });
    expect(await otp.verify("0911223344", "login", code)).toMatchObject({ reason: "too_many_attempts" });
  });

  it("a new code replaces the old one", async () => {
    const { otp } = setup();
    const first = await otp.generate("0911223344", "login");
    const second = await otp.generate("0911223344", "login");
    if (first.code !== second.code) {
      expect((await otp.verify("0911223344", "login", first.code)).valid).toBe(false);
    }
    expect((await otp.verify("0911223344", "login", second.code)).valid).toBe(true);
  });

  it("cooldown", async () => {
    const { otp, advance } = setup({ cooldownSeconds: 60 });
    await otp.generate("0911223344", "login");
    await expect(otp.generate("0911223344", "login")).rejects.toMatchObject({ code: "cooldown", retryAfterSeconds: 60 });
    advance(60);
    await expect(otp.generate("0911223344", "login")).resolves.toBeTruthy();
  });

  it("an undelivered code is invalidated", async () => {
    const { otp, store } = setup({ deliver: async () => Promise.reject(new Error("gateway down")) });
    await expect(otp.send("0911223344", "login")).rejects.toThrow("gateway down");
    expect(await store.findLatest("251911223344", "login")).toBeNull();
  });

  it("custom length and message", async () => {
    const { otp, deliver } = setup({ length: 4, message: (c, m, p) => `${p}: ${c} (${m}m)` });
    await otp.send("0911223344", "login");
    expect(deliver.mock.calls[0]![1]).toMatch(/^login: \d{4} \(5m\)$/);
  });

  it("config validation", () => {
    expect(() => new OtpManager({ store: new MemoryOtpStore(), secret: "short" })).toThrow(OtpError);
    expect(() => new OtpManager({ store: new MemoryOtpStore(), secret: SECRET, length: 3 })).toThrow(OtpError);
    const o = new OtpManager({ store: new MemoryOtpStore(), secret: SECRET });
    return expect(o.send("0911223344", "x")).rejects.toMatchObject({ code: "invalid_config" });
  });

  it("invalid phone on verify is not_found", async () => {
    const { otp } = setup();
    expect(await otp.verify("123", "login", "1")).toMatchObject({ valid: false, reason: "not_found" });
  });
});
