import { describe, expect, it, vi } from "vitest";
import { httpRequest, redact, redactValue, renderTemplate } from "../src/transport";
import { SmsError } from "../src";
import { connectError, fast, mockFetch } from "./helpers";

describe("httpRequest", () => {
  it("retries connection failures, then succeeds", async () => {
    const m = mockFetch(connectError(), connectError("ENOTFOUND"), { body: { ok: 1 } });
    const res = await httpRequest("iconic", { method: "GET", url: "https://x.test/a" }, { fetch: m.fetch, ...fast }, []);
    expect(res.json).toEqual({ ok: 1 });
    expect(m.calls).toHaveLength(3);
  });

  it("gives up after connectRetries with a network error", async () => {
    const m = mockFetch(connectError());
    const err = await httpRequest(
      "iconic",
      { method: "GET", url: "https://x.test/a" },
      { fetch: m.fetch, ...fast, connectRetries: 1 },
      [],
    ).catch((e) => e);
    expect(err).toBeInstanceOf(SmsError);
    expect(err.code).toBe("network");
    expect(err.deliveryUncertain).toBe(false);
    expect(m.calls).toHaveLength(2);
  });

  it("does not retry a reset after connecting and marks delivery uncertain", async () => {
    const m = mockFetch(connectError("ECONNRESET"));
    const err = await httpRequest("geez", { method: "POST", url: "https://x.test/a" }, { fetch: m.fetch, ...fast }, []).catch(
      (e) => e,
    );
    expect(err.code).toBe("network");
    expect(err.deliveryUncertain).toBe(true);
    expect(m.calls).toHaveLength(1);
  });

  it("times out as uncertain", async () => {
    const slow = vi.fn(
      (_u: any, init: any) =>
        new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))),
    ) as unknown as typeof fetch;
    const err = await httpRequest("afro", { method: "POST", url: "https://x.test/a" }, { fetch: slow, timeoutMs: 20 }, []).catch(
      (e) => e,
    );
    expect(err.code).toBe("timeout");
    expect(err.deliveryUncertain).toBe(true);
  });

  it("encodes form, json and query; redacts secrets in hooks and bodies", async () => {
    const events: any[] = [];
    const m = mockFetch({ body: { echo: "key SECRET123" } });
    const res = await httpRequest(
      "geez",
      { method: "GET", url: "https://x.test/a", query: { token: "SECRET123", empty: "", n: 5 } },
      { fetch: m.fetch, onHttp: (e) => events.push(e) },
      ["SECRET123"],
    );
    expect(m.calls[0]!.url.searchParams.get("token")).toBe("SECRET123");
    expect(m.calls[0]!.url.searchParams.has("empty")).toBe(false);
    expect(events[0].url).not.toContain("SECRET123");
    expect(res.text).not.toContain("SECRET123");

    const m2 = mockFetch({ body: {} });
    await httpRequest("geez", { method: "POST", url: "https://x.test/a", form: { a: "1", b: undefined } }, { fetch: m2.fetch }, []);
    expect(m2.calls[0]!.form?.toString()).toBe("a=1");
  });

  it("returns non-2xx responses for the caller to parse", async () => {
    const m = mockFetch({ status: 402, body: { success: false } });
    const res = await httpRequest("iconic", { method: "GET", url: "https://x.test/a" }, { fetch: m.fetch }, []);
    expect(res.status).toBe(402);
    expect(res.ok).toBe(false);
  });
});

describe("helpers", () => {
  it("redact / redactValue", () => {
    expect(redact("a SECRET b", ["SECRET"])).toBe("a *** b");
    expect(redactValue({ code: "123456", nested: ["x SECRET"] }, ["SECRET"], ["code"])).toEqual({
      code: "[redacted]",
      nested: ["x ***"],
    });
  });

  it("renderTemplate", () => {
    expect(renderTemplate("Hi [[fname]] [[lname]]", { firstName: "Abebe" })).toBe("Hi Abebe ");
  });
});
