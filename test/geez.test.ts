import { describe, expect, it } from "vitest";
import { extractGeezToken, geez } from "../src";
import { mockFetch } from "./helpers";

const TOKEN = "XwOhGeezToken1234OnsD";

describe("GeezSMS", () => {
  it("sends form with token, 2519 phone, shortcode_id", async () => {
    // Real GeezSMS response (live test, 2026-12-23).
    const m = mockFetch({
      body: {
        error: false,
        msg: "SMS has been sent successfully.",
        sms_units: 1,
        cost_etb: 0.2875,
        contact_count: 1,
        data: { msg: "SMS_SENT_SUCCSSFULLY", date: "2026-12-23T15:25:47+03:00", api_log_id: 10554996 },
      },
    });
    const r = await geez({ apiKey: TOKEN, senderId: "529" }, { fetch: m.fetch }).send({
      to: "+251 911 22 33 44",
      text: "ሰላም",
      callbackUrl: "https://app/cb",
    });
    const c = m.calls[0]!;
    expect(c.url.toString()).toBe("https://api.geezsms.com/api/v1/sms/send");
    expect(c.form?.get("token")).toBe(TOKEN);
    expect(c.form?.get("phone")).toBe("251911223344");
    expect(c.form?.get("msg")).toBe("ሰላም");
    expect(c.form?.get("shortcode_id")).toBe("529");
    expect(c.form?.get("callback")).toBe("https://app/cb");
    expect(r).toMatchObject({
      provider: "geez",
      messageId: "10554996",
      to: "251911223344",
      status: "sent",
      segments: 1,
      cost: 0.2875,
      currency: "ETB",
    });
  });

  it("accepts a pasted dashboard URL as the token", async () => {
    expect(extractGeezToken(`https://api.geezsms.com/api/v1/sms/send?token=${TOKEN}&phone=1`)).toBe(TOKEN);
    expect(extractGeezToken(`  ${TOKEN} `)).toBe(TOKEN);
    const m = mockFetch({ body: { error: false } });
    await geez({ apiKey: `https://x/?token=${TOKEN}` }, { fetch: m.fetch }).send({ to: "0911223344", text: "x" });
    expect(m.calls[0]!.form?.get("token")).toBe(TOKEN);
  });

  it("error: true is a failure, classified from the text", async () => {
    const m = mockFetch({ body: { error: true, msg: "Insufficient balance" } });
    const e = await geez({ apiKey: TOKEN }, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("insufficient_balance");
    expect(e.message).toContain("Insufficient balance");
    expect(e.deliveryUncertain).toBe(false);
  });

  it("invalid token text → invalid_credentials", async () => {
    const m = mockFetch({ body: { error: true, msg: "Invalid token" } });
    const e = await geez({ apiKey: TOKEN }, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_credentials");
  });

  it("unreadable 200 is uncertain", async () => {
    const m = mockFetch({ raw: "OK" });
    const e = await geez({ apiKey: TOKEN }, { fetch: m.fetch })
      .send({ to: "0911223344", text: "x" })
      .catch((x) => x);
    expect(e.code).toBe("invalid_response");
    expect(e.deliveryUncertain).toBe(true);
  });

  it("bulk posts JSON contacts; whole batch accepted", async () => {
    const m = mockFetch({ body: { error: false, msg: "queued" } });
    const r = await geez({ apiKey: TOKEN, senderId: "529" }, { fetch: m.fetch }).sendBulk({
      recipients: [{ to: "0911223344", firstName: "Abebe", lastName: "K" }, "0911223345"],
      text: "Hi [[fname]]",
      callbackUrl: "https://app/notify",
    });
    const body = m.calls[0]!.json;
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/sms/send/bulk");
    expect(body).toMatchObject({
      token: TOKEN,
      sender_id: "529",
      msg: "Hi [[fname]]",
      notify_url: "https://app/notify",
      contacts: [{ phone_number: "251911223344", fname: "Abebe", lname: "K" }, { phone_number: "251911223345" }],
    });
    expect(r.accepted.map((a) => a.to)).toEqual(["251911223344", "251911223345"]);
  });

  it("balance uses header and token query; parses the real response", async () => {
    // Real GeezSMS response (live test, 2026-12-23).
    const m = mockFetch({
      body: {
        error: false,
        msg: "Sufficient balance",
        data: {
          billing_id: 2994,
          recipients: 1,
          units_per_message: 0,
          required_units: 0,
          total_amount: "23053.1875 ETB",
          total_sms: 80185,
        },
      },
    });
    const b = await geez({ apiKey: TOKEN }, { fetch: m.fetch }).getBalance();
    expect(m.calls[0]!.headers["X-GeezSMS-Key"]).toBe(TOKEN);
    expect(m.calls[0]!.url.searchParams.get("token")).toBe(TOKEN);
    expect(b).toMatchObject({ provider: "geez", available: 23053.1875, currency: "ETB", smsUnits: 80185, reserved: null });
  });

  it("balance also reads a plain numeric field", async () => {
    const m = mockFetch({ body: { error: false, data: { available_balance: "1,250.50" } } });
    const b = await geez({ apiKey: TOKEN }, { fetch: m.fetch }).getBalance();
    expect(b.available).toBe(1250.5);
    expect(b.currency).toBe("ETB");
  });

  it("native OTP", async () => {
    const m = mockFetch({ body: { error: false, code: "1234", api_log_id: 9 } });
    const r = await geez({ apiKey: TOKEN }, { fetch: m.fetch }).sendNativeOtp("0911223344");
    expect(m.calls[0]!.url.pathname).toBe("/api/v1/sms/otp");
    expect(r.code).toBe("1234");
    expect(r.messageId).toBe("9");
    expect(JSON.stringify(r.raw)).not.toContain("1234");
  });
});
