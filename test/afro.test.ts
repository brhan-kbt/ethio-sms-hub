import { describe, expect, it } from "vitest";
import { afro } from "../src";
import { mockFetch } from "./helpers";

const KEY = "afro-token-abcdef123456";
const cfg = { apiKey: KEY, identifierId: "e80ad9d8", senderName: "YagoutPay" };

describe("AfroMessage", () => {
  it("POSTs JSON /send with Bearer auth and +251 phone", async () => {
    // Real AfroMessage response shape (live test, 2026-12-23).
    const m = mockFetch({
      body: {
        acknowledge: "success",
        response: { status: "Send is in progress...", message_id: "m-1", message: "Hello", to: "+251911223344" },
      },
    });
    const r = await afro(cfg, { fetch: m.fetch }).send({ to: "0911223344", text: "Hello" });
    const c = m.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url.toString()).toBe("https://api.afromessage.com/api/send");
    expect(c.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(c.json).toEqual({ from: "e80ad9d8", sender: "YagoutPay", to: "+251911223344", message: "Hello" });
    // The message is not in the URL (unlike a GET /send).
    expect(c.url.search).toBe("");
    expect(r).toMatchObject({ provider: "afro", messageId: "m-1", to: "251911223344", status: "queued" });
  });

  it("acknowledge error → SmsError with errors joined", async () => {
    const m = mockFetch({ body: { acknowledge: "error", response: { errors: ["Invalid phone number"] } } });
    const e = await afro(cfg, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_recipient");
    expect(e.message).toContain("Invalid phone number");
  });

  it("401 → invalid_credentials", async () => {
    const m = mockFetch({ status: 401, body: { acknowledge: "error", response: { message: "Unauthorized" } } });
    const e = await afro(cfg, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_credentials");
  });

  it("bulk: same text → to[] of numbers", async () => {
    const m = mockFetch({ body: { acknowledge: "success", response: { campaign_id: "c-9" } } });
    const r = await afro(cfg, { fetch: m.fetch }).sendBulk({
      recipients: ["0911223344", "0911223345"],
      text: "News",
      campaign: "dec",
    });
    const body = m.calls[0]!.json;
    expect(m.calls[0]!.url.pathname).toBe("/api/bulk_send");
    expect(body).toMatchObject({ to: ["+251911223344", "+251911223345"], message: "News", campaign: "dec" });
    expect(r.batchId).toBe("c-9");
    expect(r.accepted).toHaveLength(2);
  });

  it("bulk: placeholders → personalized {to, message}[]", async () => {
    const m = mockFetch({ body: { acknowledge: "success", response: {} } });
    await afro(cfg, { fetch: m.fetch }).sendBulk({
      recipients: [
        { to: "0911223344", firstName: "Abebe" },
        { to: "0911223345", firstName: "Sara" },
      ],
      text: "Hi [[fname]]",
    });
    expect(m.calls[0]!.json.to).toEqual([
      { to: "+251911223344", message: "Hi Abebe" },
      { to: "+251911223345", message: "Hi Sara" },
    ]);
    expect(m.calls[0]!.json.message).toBeUndefined();
  });

  it("bulk with one recipient uses /send", async () => {
    const m = mockFetch({ body: { acknowledge: "success", response: { message_id: "m-2" } } });
    const r = await afro(cfg, { fetch: m.fetch }).sendBulk({ recipients: [{ to: "0911223344", firstName: "A" }], text: "Hi [[fname]]" });
    expect(m.calls[0]!.url.pathname).toBe("/api/send");
    expect(m.calls[0]!.json.message).toBe("Hi A");
    expect(r.accepted[0]!.messageId).toBe("m-2");
  });

  it("native OTP challenge: query params, code hidden from raw", async () => {
    const m = mockFetch({
      body: { acknowledge: "success", response: { verificationId: "vc-1", message_id: "m-3", code: "123456" } },
    });
    const r = await afro(cfg, { fetch: m.fetch }).sendNativeOtp("0911223344", {
      length: 6,
      ttlSeconds: 600,
      type: "alphanumeric",
      prefix: "Your code is",
    });
    const q = m.calls[0]!.url.searchParams;
    expect(m.calls[0]!.method).toBe("GET");
    expect(m.calls[0]!.url.pathname).toBe("/api/challenge");
    expect(Object.fromEntries(q)).toMatchObject({
      from: "e80ad9d8",
      sender: "YagoutPay",
      to: "+251911223344",
      len: "6",
      t: "2",
      ttl: "600",
      pr: "Your code is",
      sb: "1",
    });
    expect(r).toMatchObject({ verificationId: "vc-1", messageId: "m-3", code: "123456" });
    expect(JSON.stringify(r.raw)).not.toContain("123456");
  });

  it("verify: success → valid", async () => {
    const m = mockFetch({ body: { acknowledge: "success", response: { phone: "+251911223344", verificationId: "vc-1" } } });
    const r = await afro(cfg, { fetch: m.fetch }).verifyNativeOtp("0911223344", "vc-1", "123456");
    expect(Object.fromEntries(m.calls[0]!.url.searchParams)).toEqual({ to: "+251911223344", vc: "vc-1", code: "123456" });
    expect(r.valid).toBe(true);
  });

  it("verify: rejected code → valid false (no throw), code redacted", async () => {
    // Real AfroMessage response (live test, 2026-12-23).
    const reason =
      "Seems like we dont have this code in our database for this phone or verification id. Please try again...";
    const m = mockFetch({
      body: {
        acknowledge: "error",
        response: { errors: [reason], relatedObject: "/api/verify?to=%2B251911223344&vc=vc-1&code=482913" },
      },
    });
    const r = await afro(cfg, { fetch: m.fetch }).verifyNativeOtp("0911223344", "vc-1", "482913");
    expect(r).toMatchObject({ valid: false, reason });
    expect(JSON.stringify(r.raw)).not.toContain("482913");
  });

  it("verify: bad credentials throw", async () => {
    const m = mockFetch({ status: 401, body: { acknowledge: "error", response: { message: "Unauthorized" } } });
    const e = await afro(cfg, { fetch: m.fetch })
      .verifyNativeOtp("0911223344", "vc-1", "1")
      .catch((x) => x);
    expect(e.code).toBe("invalid_credentials");
  });
});
