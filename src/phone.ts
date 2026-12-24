import { SmsError } from "./errors";

/**
 * Output styles:
 * - "international": 2519XXXXXXXX (GeezSMS)
 * - "e164":          +2519XXXXXXXX (AfroMessage, IconicSMS)
 * - "local":         09XXXXXXXX
 */
export type PhoneStyle = "international" | "e164" | "local";

// Ethiopian mobile numbers: 9 (Ethio Telecom) or 7 (Safaricom) + 8 digits.
const MOBILE = /^251[79]\d{8}$/;

function toInternationalDigits(input: string): string | null {
  if (typeof input !== "string") return null;
  const digits = input.replace(/\D/g, "");
  let n: string;
  if (digits.startsWith("251") && digits.length === 12) n = digits;
  else if (digits.startsWith("0") && digits.length === 10) n = "251" + digits.slice(1);
  else if (digits.length === 9 && (digits[0] === "9" || digits[0] === "7")) n = "251" + digits;
  else if (digits.startsWith("002519") || digits.startsWith("002517")) n = digits.slice(2);
  else return null;
  return MOBILE.test(n) ? n : null;
}

export function isValidEthiopianMobile(input: string): boolean {
  return toInternationalDigits(input) !== null;
}

/**
 * Normalize an Ethiopian mobile number. Accepts 09…, 07…, 9…, 7…, 2519…,
 * +2519…, 002519… with any spaces or dashes. Throws `invalid_recipient`.
 */
export function normalizeEthiopianPhone(input: string, style: PhoneStyle = "international"): string {
  const n = toInternationalDigits(input);
  if (!n) {
    throw new SmsError(
      "invalid_recipient",
      `Not an Ethiopian mobile number: "${String(input)}". Use 09XXXXXXXX, 07XXXXXXXX or 2519XXXXXXXX.`,
    );
  }
  return formatInternational(n, style);
}

function formatInternational(n: string, style: PhoneStyle): string {
  switch (style) {
    case "e164":
      return "+" + n;
    case "local":
      return "0" + n.slice(3);
    default:
      return n;
  }
}
