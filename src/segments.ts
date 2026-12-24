// SMS segment counting (GSM 03.38 7-bit vs UCS-2).
// Amharic (Ge'ez script) is not in the GSM alphabet, so it is always UCS-2.

const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
// Extension table characters take two septets (escape + char).
const GSM_EXTENDED = "^{}\\[~]|€\f";

const BASIC = new Set(Array.from(GSM_BASIC));
const EXTENDED = new Set(Array.from(GSM_EXTENDED));

export type SmsEncoding = "gsm7" | "ucs2";

export interface SegmentInfo {
  encoding: SmsEncoding;
  /** Length in encoding units (GSM septets or UTF-16 code units). */
  length: number;
  segments: number;
  /** Units available per segment for this message. */
  perSegment: number;
  /** Units left before the next segment starts. */
  remaining: number;
}

export function detectEncoding(text: string): SmsEncoding {
  for (const ch of text) {
    if (!BASIC.has(ch) && !EXTENDED.has(ch)) return "ucs2";
  }
  return "gsm7";
}

export function countSegments(text: string): SegmentInfo {
  const encoding = detectEncoding(text);
  let length = 0;
  if (encoding === "gsm7") {
    for (const ch of text) length += EXTENDED.has(ch) ? 2 : 1;
  } else {
    length = text.length; // UTF-16 code units; surrogate pairs count as 2
  }
  const single = encoding === "gsm7" ? 160 : 70;
  const multi = encoding === "gsm7" ? 153 : 67;

  if (length === 0) return { encoding, length, segments: 0, perSegment: single, remaining: single };
  if (length <= single) {
    return { encoding, length, segments: 1, perSegment: single, remaining: single - length };
  }
  const segments = Math.ceil(length / multi);
  return { encoding, length, segments, perSegment: multi, remaining: segments * multi - length };
}
