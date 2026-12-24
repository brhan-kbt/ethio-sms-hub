import { describe, expect, it } from "vitest";
import {
  isFinalStatus,
  normalizeDeliveryStatus,
  parseAfroCallback,
  parseGeezCallback,
  parseIconicWebhook,
  shouldReplaceStatus,
  verifyWebhookSecret,
} from "../src";

// Example payload from the IconicSMS Postman collection.
const iconicDelivered = {
  type: "message.delivered",
  created_at: "2026-10-01T10:00:05+03:00",
  livemode: true,
  data: {
    object: "message",
    id: "0b9a6f1e-5c1d-4b7e-9a51-3f4a2d7c8e90",
    status: "delivered",
    from: "ICONIC",
    to: "+251900000000",
    client_reference: null,
    provider: "sendet_gateway",
    provider_message_id: "908703ee-3898-4b45-b0e9-6fb05d7619a5",
    segment_count: 1,
    encoding: "gsm7",
    billing_status: "billed",
    created_at: "2026-10-01 10:00:00.000000",
    sent_at: "2026-10-01 10:00:01.000000",
    delivered_at: "2026-10-01 10:00:05.000000",
    undelivered_at: null,
    expired_at: null,
    last_dlr_status: "DELIVRD",
  },
};

describe("parseIconicWebhook", () => {
  it("delivered", () => {
    const r = parseIconicWebhook(iconicDelivered)!;
    expect(r).toMatchObject({
      provider: "iconic",
      messageId: "0b9a6f1e-5c1d-4b7e-9a51-3f4a2d7c8e90",
      status: "delivered",
      providerStatus: "DELIVRD",
      to: "251900000000",
      errorReason: null,
    });
    expect(r.occurredAt?.toISOString()).toBe("2026-10-01T10:00:05.000Z");
  });

  it("accepts a JSON string and reports failures", () => {
    const failed = {
      ...iconicDelivered,
      type: "message.failed",
      data: { ...iconicDelivered.data, status: "failed", last_dlr_status: "UNDELIV" },
    };
    const r = parseIconicWebhook(JSON.stringify(failed))!;
    expect(r.status).toBe("failed");
    expect(r.errorReason).toBe("UNDELIV");
  });

  it("ignores non-message events", () => {
    expect(parseIconicWebhook({ type: "balance.low", data: { object: "wallet", id: "w1" } })).toBeNull();
    expect(parseIconicWebhook({})).toBeNull();
    expect(parseIconicWebhook("not json at all")).toBeNull();
  });
});

describe("parseGeezCallback", () => {
  it("documented sample", () => {
    const r = parseGeezCallback({
      message_status: "success",
      log: "async 908703ee-3898-4b45-b0e9-6fb05d7619a5",
      phone: "25100000000",
      message: "Test message",
      api_log_id: 6569829,
    })!;
    expect(r).toMatchObject({ provider: "geez", messageId: "6569829", status: "sent", providerStatus: "success" });
  });

  it("form-encoded body", () => {
    expect(parseGeezCallback("api_log_id=5&message_status=failed")!.status).toBe("failed");
    expect(parseGeezCallback({ message_status: "success" })).toBeNull();
  });
});

describe("parseAfroCallback", () => {
  it("query-style callback", () => {
    const r = parseAfroCallback(new URLSearchParams({ message_id: "m1", status: "Delivered", to: "+251911223344" }))!;
    expect(r).toMatchObject({ provider: "afro", messageId: "m1", status: "delivered", to: "251911223344" });
    expect(parseAfroCallback({ status: "Delivered" })).toBeNull();
  });
});

describe("status helpers", () => {
  it("normalize", () => {
    expect(normalizeDeliveryStatus("message.queued")).toBe("queued");
    expect(normalizeDeliveryStatus("DELIVRD")).toBe("delivered");
    expect(normalizeDeliveryStatus("weird")).toBe("unknown");
  });

  it("a late 'sent' does not overwrite 'delivered'", () => {
    expect(shouldReplaceStatus("queued", "sent")).toBe(true);
    expect(shouldReplaceStatus("delivered", "sent")).toBe(false);
    expect(shouldReplaceStatus(null, "queued")).toBe(true);
    expect(shouldReplaceStatus("delivered", "failed")).toBe(false);
    expect(isFinalStatus("expired")).toBe(true);
  });

  it("verifyWebhookSecret", () => {
    expect(verifyWebhookSecret("abc123", "abc123")).toBe(true);
    expect(verifyWebhookSecret("abc124", "abc123")).toBe(false);
    expect(verifyWebhookSecret("abc", "abc123")).toBe(false);
    expect(verifyWebhookSecret("", "")).toBe(false);
    expect(verifyWebhookSecret(undefined, "x")).toBe(false);
  });
});
