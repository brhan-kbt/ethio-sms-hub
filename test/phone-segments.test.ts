import { describe, expect, it } from "vitest";
import { countSegments, detectEncoding, isValidEthiopianMobile, normalizeEthiopianPhone, SmsError } from "../src";

describe("normalizeEthiopianPhone", () => {
  it.each([
    ["0911223344", "251911223344"],
    ["0711223344", "251711223344"],
    ["911223344", "251911223344"],
    ["251911223344", "251911223344"],
    ["+251 911-22-33-44", "251911223344"],
    ["00251911223344", "251911223344"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeEthiopianPhone(input)).toBe(expected);
  });

  it("formats styles", () => {
    expect(normalizeEthiopianPhone("0911223344", "e164")).toBe("+251911223344");
    expect(normalizeEthiopianPhone("+251911223344", "local")).toBe("0911223344");
  });

  it.each(["", "12345", "0111223344", "251111223344", "09112233445", "abc"])("rejects %s", (input) => {
    expect(isValidEthiopianMobile(input)).toBe(false);
    expect(() => normalizeEthiopianPhone(input)).toThrow(SmsError);
    try {
      normalizeEthiopianPhone(input);
    } catch (e) {
      expect((e as SmsError).code).toBe("invalid_recipient");
    }
  });
});

describe("countSegments", () => {
  it("plain text is GSM-7", () => {
    expect(countSegments("Hello").encoding).toBe("gsm7");
    expect(countSegments("a".repeat(160)).segments).toBe(1);
    expect(countSegments("a".repeat(161)).segments).toBe(2);
    expect(countSegments("a".repeat(306)).segments).toBe(2);
    expect(countSegments("a".repeat(307)).segments).toBe(3);
  });

  it("extension characters count twice", () => {
    expect(countSegments("€").length).toBe(2);
    expect(countSegments("{".repeat(80)).segments).toBe(1);
    expect(countSegments("{".repeat(81)).segments).toBe(2);
  });

  it("Amharic is UCS-2", () => {
    expect(detectEncoding("ሰላም")).toBe("ucs2");
    expect(countSegments("ሀ".repeat(70)).segments).toBe(1);
    expect(countSegments("ሀ".repeat(71)).segments).toBe(2);
    expect(countSegments("ሀ".repeat(134)).segments).toBe(2);
    expect(countSegments("ሀ".repeat(135)).segments).toBe(3);
  });

  it("empty text", () => {
    expect(countSegments("").segments).toBe(0);
  });
});
