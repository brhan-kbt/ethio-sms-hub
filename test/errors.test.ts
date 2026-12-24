import { describe, expect, it } from "vitest";
import { isSmsError, SmsError } from "../src";
import { classifyErrorText, classifyHttpStatus, isUncertainStatus } from "../src/errors";

describe("errors", () => {
  it.each([
    ["Account balance is too low. Please refill", "insufficient_balance"],
    ["Invalid token", "invalid_credentials"],
    ["Unauthorized", "invalid_credentials"],
    ["Sender name not approved", "invalid_sender"],
    ["Invalid phone number", "invalid_recipient"],
    ["Message too long", "message_too_long"],
    ["Too many requests", "rate_limited"],
    ["Something odd", "provider_error"],
  ])("classifyErrorText(%s) → %s", (text, code) => {
    expect(classifyErrorText(text)).toBe(code);
  });

  it("falls back to the HTTP status", () => {
    expect(classifyErrorText("???", 402)).toBe("insufficient_balance");
    expect(classifyHttpStatus(401)).toBe("invalid_credentials");
    expect(classifyHttpStatus(403)).toBe("invalid_credentials");
    expect(classifyHttpStatus(409)).toBe("conflict");
    expect(classifyHttpStatus(422)).toBe("validation_failed");
    expect(classifyHttpStatus(429)).toBe("rate_limited");
    expect(classifyHttpStatus(500)).toBe("provider_error");
    expect(classifyHttpStatus()).toBe("provider_error");
  });

  it("isUncertainStatus", () => {
    expect(isUncertainStatus(200)).toBe(true);
    expect(isUncertainStatus(502)).toBe(true);
    expect(isUncertainStatus(400)).toBe(false);
  });

  it("SmsError shape and JSON (no raw body)", () => {
    const e = new SmsError("timeout", "slow", {
      provider: "iconic",
      httpStatus: 504,
      deliveryUncertain: true,
      requestId: "r1",
      raw: { secret: "x" },
      cause: new Error("inner"),
    });
    expect(isSmsError(e)).toBe(true);
    expect(isSmsError(new Error("x"))).toBe(false);
    expect(e).toBeInstanceOf(Error);
    expect(e.retryable).toBe(false);
    expect((e as any).cause).toBeInstanceOf(Error);
    expect(JSON.parse(JSON.stringify(e))).toEqual({
      name: "SmsError",
      code: "timeout",
      message: "slow",
      provider: "iconic",
      httpStatus: 504,
      retryable: false,
      deliveryUncertain: true,
      requestId: "r1",
    });
  });
});
