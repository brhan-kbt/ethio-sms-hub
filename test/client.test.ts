import { describe, expect, it, vi } from "vitest";
import { canFallback, createSmsClient, SmsError, type SmsProvider } from "../src";

function fake(name: "afro" | "geez" | "iconic", behaviour: () => Promise<any>, extra: Partial<SmsProvider> = {}): SmsProvider {
  return {
    name,
    capabilities: { bulk: false, asyncBulk: false, balance: false, nativeOtp: false, nativeOtpVerify: false, deliveryReports: false },
    isConfigured: async () => true,
    send: vi.fn(behaviour),
    ...extra,
  };
}
const ok = (provider: string) => async () => ({ provider, messageId: "1", to: "251911223344", status: "sent", raw: {} });
const fail = (code: any, deliveryUncertain = false) => async () => {
  throw new SmsError(code, code, { deliveryUncertain });
};
const msg = { to: "0911223344", text: "x" };

describe("SmsClient", () => {
  it("uses the active provider from a function on every send", async () => {
    let active: any = "geez";
    const providers = { afro: fake("afro", ok("afro")), geez: fake("geez", ok("geez")), iconic: fake("iconic", ok("iconic")) };
    const sms = createSmsClient({ providers, active: () => active });
    expect((await sms.send(msg)).provider).toBe("geez");
    active = "iconic";
    expect((await sms.send(msg)).provider).toBe("iconic");
  });

  it("falls back to defaultProvider, then first provider, when active is empty", async () => {
    const providers = { afro: fake("afro", ok("afro")), iconic: fake("iconic", ok("iconic")) };
    expect(await createSmsClient({ providers, active: () => null }).activeProvider()).toBe("afro");
    expect(await createSmsClient({ providers, active: () => null, defaultProvider: "iconic" }).activeProvider()).toBe("iconic");
  });

  it("throws when the active provider is not registered", async () => {
    const sms = createSmsClient({ providers: { afro: fake("afro", ok("afro")) }, active: () => "iconic" });
    await expect(sms.send(msg)).rejects.toMatchObject({ code: "not_configured" });
  });

  it("no fallback by default", async () => {
    const providers = { iconic: fake("iconic", fail("network")), geez: fake("geez", ok("geez")) };
    const sms = createSmsClient({ providers, active: "iconic" });
    await expect(sms.send(msg)).rejects.toMatchObject({ code: "network" });
    expect(providers.geez.send).not.toHaveBeenCalled();
  });

  it("falls back on a safe failure and reports it", async () => {
    const onFallback = vi.fn();
    const onError = vi.fn();
    const onSent = vi.fn();
    const providers = { iconic: fake("iconic", fail("insufficient_balance")), geez: fake("geez", ok("geez")) };
    const sms = createSmsClient({ providers, active: "iconic", fallback: ["geez"], hooks: { onFallback, onError, onSent } });
    expect((await sms.send(msg)).provider).toBe("geez");
    expect(onFallback).toHaveBeenCalledWith(expect.objectContaining({ from: "iconic", to: "geez" }));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ provider: "geez" }));
  });

  it("never falls back when delivery is uncertain (no duplicate SMS)", async () => {
    const providers = { iconic: fake("iconic", fail("timeout", true)), geez: fake("geez", ok("geez")) };
    const sms = createSmsClient({ providers, active: "iconic", fallback: ["geez"] });
    await expect(sms.send(msg)).rejects.toMatchObject({ code: "timeout" });
    expect(providers.geez.send).not.toHaveBeenCalled();
  });

  it("does not fall back for an invalid number", async () => {
    const providers = { iconic: fake("iconic", fail("invalid_recipient")), geez: fake("geez", ok("geez")) };
    const sms = createSmsClient({ providers, active: "iconic", fallback: ["geez"] });
    await expect(sms.send(msg)).rejects.toMatchObject({ code: "invalid_recipient" });
    expect(providers.geez.send).not.toHaveBeenCalled();
  });

  it("wraps unknown errors as uncertain provider_error", async () => {
    const providers = {
      iconic: fake("iconic", async () => {
        throw new Error("boom");
      }),
      geez: fake("geez", ok("geez")),
    };
    const sms = createSmsClient({ providers, active: "iconic", fallback: ["geez"] });
    await expect(sms.send(msg)).rejects.toMatchObject({ code: "provider_error", deliveryUncertain: true });
  });

  it("balance and bulk report unsupported", async () => {
    const sms = createSmsClient({ providers: { afro: fake("afro", ok("afro")) } });
    await expect(sms.getBalance()).rejects.toMatchObject({ code: "unsupported" });
    await expect(sms.sendBulk({ recipients: ["0911223344"], text: "x" })).rejects.toMatchObject({ code: "unsupported" });
  });

  it("via() gives the provider", () => {
    const iconicP = fake("iconic", ok("iconic"));
    const sms = createSmsClient({ providers: { iconic: iconicP } });
    expect(sms.via("iconic")).toBe(iconicP);
  });

  it("canFallback rules", () => {
    expect(canFallback(new SmsError("network", "x"))).toBe(true);
    expect(canFallback(new SmsError("not_configured", "x"))).toBe(true);
    expect(canFallback(new SmsError("timeout", "x", { deliveryUncertain: true }))).toBe(false);
    expect(canFallback(new SmsError("message_too_long", "x"))).toBe(false);
    expect(canFallback(new Error("x"))).toBe(false);
  });

  it("requires at least one provider", () => {
    expect(() => createSmsClient({ providers: {} })).toThrow(SmsError);
  });
});
