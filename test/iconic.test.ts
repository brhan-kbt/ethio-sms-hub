import { describe, expect, it } from "vitest";
import { iconic, SmsError } from "../src";
import { fast, mockFetch } from "./helpers";

const KEY = "iconicsms_live_sk_abcdef123456";

// Shapes from the IconicSMS Postman collection examples.
const sendOk = {
  success: true,
  data: {
    message: {
      id: "0b9a6f1e-5c1d-4b7e-9a51-3f4a2d7c8e90",
      to: "+251911223344",
      from: "ICONIC",
      status: "queued",
      message_type: "sms",
      segment_count: 1,
      estimated_cost: "0.350000",
    },
  },
  meta: { request_id: "req_1" },
  error: null,
};

const err = (status: number, code: string, message: string, details: unknown = []) => ({
  status,
  body: { success: false, data: null, meta: { request_id: "req_err" }, error: { code, message, details } },
});

describe("IconicSMS", () => {
  it("sends with header + token, +251 phone, sender", async () => {
    const m = mockFetch({ status: 202, body: sendOk });
    const p = iconic({ apiKey: KEY, senderId: "YAGOUT" }, { fetch: m.fetch });
    const r = await p.send({ to: "0911223344", text: "Hello" });

    const c = m.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url.toString()).toBe("https://api.iconicsms.et/api/v1/sms/send");
    expect(c.headers["X-IconicSMS-Key"]).toBe(KEY);
    expect(c.form?.get("token")).toBe(KEY);
    expect(c.form?.get("phone")).toBe("+251911223344");
    expect(c.form?.get("msg")).toBe("Hello");
    expect(c.form?.get("shortcode_id")).toBe("YAGOUT");

    expect(r).toMatchObject({
      provider: "iconic",
      messageId: "0b9a6f1e-5c1d-4b7e-9a51-3f4a2d7c8e90",
      to: "251911223344",
      status: "queued",
      segments: 1,
      cost: 0.35,
    });
  });

  it("uses a custom base URL and per-message sender", async () => {
    const m = mockFetch({ status: 202, body: sendOk });
    await iconic({ apiKey: KEY, baseUrl: "https://alt.example/" }, { fetch: m.fetch }).send({
      to: "0911223344",
      text: "x",
      sender: "OTHER",
    });
    expect(m.calls[0]!.url.toString()).toBe("https://alt.example/api/v1/sms/send");
    expect(m.calls[0]!.form?.get("shortcode_id")).toBe("OTHER");
  });

  it.each([
    [401, "invalid_api_key", "invalid_credentials"],
    [402, "insufficient_balance", "insufficient_balance"],
    [422, "invalid_recipient", "invalid_recipient"],
    [409, "idempotency_conflict", "conflict"],
  ])("maps HTTP %i %s → %s", async (status, providerCode, code) => {
    const m = mockFetch(err(status, providerCode, "nope"));
    const e = await iconic({ apiKey: KEY }, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e).toBeInstanceOf(SmsError);
    expect(e.code).toBe(code);
    expect(e.httpStatus).toBe(status);
    expect(e.requestId).toBe("req_err");
    expect(e.deliveryUncertain).toBe(false);
  });

  it("5xx is uncertain", async () => {
    const m = mockFetch({ status: 503, raw: "<html>down</html>" });
    const e = await iconic({ apiKey: KEY }, { fetch: m.fetch, ...fast })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_response");
    expect(e.deliveryUncertain).toBe(true);
  });

  it("not configured without a key, before any request", async () => {
    const m = mockFetch({ body: sendOk });
    const p = iconic(() => ({ apiKey: " " }), { fetch: m.fetch });
    expect(await p.isConfigured()).toBe(false);
    const e = await p.send({ to: "0911223344", text: "x" }).catch((x) => x);
    expect(e.code).toBe("not_configured");
    expect(m.calls).toHaveLength(0);
  });

  it("rejects invalid phone before any request", async () => {
    const m = mockFetch({ body: sendOk });
    const e = await iconic({ apiKey: KEY }, { fetch: m.fetch })
      .send({ to: "123", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_recipient");
    expect(m.calls).toHaveLength(0);
  });

  it("reads config from a function on every call", async () => {
    let key = "iconicsms_live_sk_first0001";
    const m = mockFetch({ status: 202, body: sendOk });
    const p = iconic(() => ({ apiKey: key }), { fetch: m.fetch });
    await p.send({ to: "0911223344", text: "a" });
    key = "iconicsms_live_sk_second002";
    await p.send({ to: "0911223344", text: "b" });
    expect(m.calls.map((c) => c.headers["X-IconicSMS-Key"])).toEqual([
      "iconicsms_live_sk_first0001",
      "iconicsms_live_sk_second002",
    ]);
  });

  it("balance", async () => {
    const m = mockFetch({
      body: {
        success: true,
        data: { billing_id: 7, available_balance: "1517.600000", reserved_balance: "0.000000", currency: "ETB" },
      },
    });
    const b = await iconic({ apiKey: KEY }, { fetch: m.fetch }).getBalance();
    expect(m.calls[0]!.method).toBe("GET");
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/balance");
    expect(m.calls[0]!.url.search).toBe(""); // key only in header
    expect(b).toMatchObject({ provider: "iconic", available: 1517.6, reserved: 0, currency: "ETB" });
  });

  it("sync bulk with accepted and rejected contacts", async () => {
    const m = mockFetch({
      status: 202,
      body: {
        success: true,
        data: {
          total_contacts: 2,
          accepted_count: 1,
          rejected_count: 1,
          estimated_cost: "0.350000",
          currency: "ETB",
          messages: [{ index: 0, phone_number: "+251911223344", message_id: "m1", status: "queued" }],
          rejected: [{ index: 1, phone_number: "251700000000", error_code: "invalid_recipient", message: "bad" }],
        },
      },
    });
    const r = await iconic({ apiKey: KEY }, { fetch: m.fetch }).sendBulk({
      recipients: [{ to: "0911223344", firstName: "Abebe" }, "0700000000"],
      text: "Hi [[fname]]",
    });
    const body = m.calls[0]!.json;
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/sms/send/bulk");
    expect(body.contacts).toEqual([{ phone_number: "+251911223344", fname: "Abebe" }, { phone_number: "+251700000000" }]);
    expect(body.msg).toBe("Hi [[fname]]");
    expect(r.accepted).toEqual([{ index: 0, to: "251911223344", messageId: "m1" }]);
    expect(r.rejected[0]).toMatchObject({ index: 1, code: "invalid_recipient" });
    expect(r.cost).toBe(0.35);
  });

  it("sync bulk refuses more than 1000", async () => {
    const m = mockFetch({ body: {} });
    const e = await iconic({ apiKey: KEY }, { fetch: m.fetch })
      .sendBulk({ recipients: Array.from({ length: 1001 }, () => "0911223344"), text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("validation_failed");
    expect(m.calls).toHaveLength(0);
  });

  it("native OTP returns the code but not in raw", async () => {
    const m = mockFetch({
      status: 202,
      body: { success: true, data: { code: "482913", message: { id: "otp1", message_type: "otp" } } },
    });
    const r = await iconic({ apiKey: KEY }, { fetch: m.fetch }).sendNativeOtp("0911223344", {
      template: "Code: [[code]]",
    });
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/sms/otp");
    expect(m.calls[0]!.form?.get("msg")).toBe("Code: [[code]]");
    expect(r.code).toBe("482913");
    expect(r.messageId).toBe("otp1");
    expect(JSON.stringify(r.raw)).not.toContain("482913");
  });

  it("async bulk sends Idempotency-Key and reads the batch", async () => {
    const m = mockFetch({
      status: 202,
      body: {
        success: true,
        data: { batch_id: "b1", status: "accepted", total_contacts: 2, status_url: "https://x/b1" },
      },
    });
    const r = await iconic({ apiKey: KEY }, { fetch: m.fetch }).sendBulkAsync(
      { recipients: ["0911223344", "0911223345"], text: "x" },
      { idempotencyKey: "idem-1" },
    );
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/sms/send/bulk/async");
    expect(m.calls[0]!.headers["Idempotency-Key"]).toBe("idem-1");
    expect(r).toMatchObject({ batchId: "b1", status: "accepted", totalContacts: 2, idempotencyKey: "idem-1" });
  });

  it("generates an Idempotency-Key when none is given", async () => {
    const m = mockFetch({ status: 202, body: { success: true, data: { batch_id: "b2", status: "accepted" } } });
    const r = await iconic({ apiKey: KEY }, { fetch: m.fetch }).sendBulkAsync({ recipients: ["0911223344"], text: "x" });
    expect(r.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(m.calls[0]!.headers["Idempotency-Key"]).toBe(r.idempotencyKey);
  });

  it("batch status, contacts, pause/resume/cancel", async () => {
    const m = mockFetch(
      {
        body: {
          success: true,
          data: {
            batch_id: "b1",
            status: "sending",
            total_contacts: 3,
            processed_contacts: 2,
            accepted_contacts: 3,
            failed_contacts: 0,
            messages: { queued: 1, delivered: 1 },
            estimated_cost: "1.05",
            currency: "ETB",
          },
        },
      },
      {
        body: {
          success: true,
          data: {
            batch_id: "b1",
            contacts: [{ phone_number: "+251911223344", status: "sent", message_id: "m1", message_status: "delivered" }],
            total: 1,
            limit: 50,
            offset: 0,
          },
        },
      },
      { status: 202, body: { success: true, data: { batch_id: "b1", status: "paused" } } },
      { status: 202, body: { success: true, data: { batch_id: "b1", status: "sending" } } },
      { status: 202, body: { success: true, data: { batch_id: "b1", status: "cancelled" } } },
    );
    const p = iconic({ apiKey: KEY }, { fetch: m.fetch });

    const batch = await p.getBulkBatch("b1");
    expect(batch).toMatchObject({ status: "sending", processedContacts: 2, estimatedCost: 1.05 });
    expect(batch.messages).toEqual({ queued: 1, delivered: 1 });

    const list = await p.listBulkContacts("b1", { status: "sent", limit: 50 });
    expect(m.calls[1]!.url.pathname).toBe("/api/v1/sms/send/bulk/b1/contacts");
    expect(m.calls[1]!.url.searchParams.get("status")).toBe("sent");
    expect(list.contacts[0]).toMatchObject({ phone: "251911223344", messageStatus: "delivered" });

    expect((await p.pauseBulk("b1")).status).toBe("paused");
    expect((await p.resumeBulk("b1")).status).toBe("sending");
    expect((await p.cancelBulk("b1")).status).toBe("cancelled");
    expect(m.calls.slice(2).map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "POST /api/v1/sms/send/bulk/b1/pause",
      "POST /api/v1/sms/send/bulk/b1/resume",
      "POST /api/v1/sms/send/bulk/b1/cancel",
    ]);
  });

  it("isTestKey", async () => {
    expect(await iconic({ apiKey: "iconicsms_test_sk_x1234" }).isTestKey()).toBe(true);
    expect(await iconic({ apiKey: KEY }).isTestKey()).toBe(false);
  });
});
