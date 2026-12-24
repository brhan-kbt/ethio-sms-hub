import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { normalizeEthiopianPhone } from "../phone";
import type { OtpRecord, OtpStore } from "./stores";

export type OtpFailureReason = "not_found" | "expired" | "used" | "too_many_attempts" | "invalid_code";

export type OtpVerifyResult =
  | { valid: true; record: OtpRecord }
  | { valid: false; reason: OtpFailureReason; attemptsLeft?: number };

export class OtpError extends Error {
  readonly code: "cooldown" | "invalid_config";
  readonly retryAfterSeconds?: number;
  constructor(code: "cooldown" | "invalid_config", message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "OtpError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface OtpManagerOptions {
  store: OtpStore;
  /**
   * Server-side secret used to hash codes (HMAC-SHA256). With it, a leaked
   * database alone is not enough to read codes. Keep it out of the database.
   */
  secret: string;
  /** Digits in a code, 4–8. Default 6. */
  length?: number;
  /** Code lifetime. Default 300 s. */
  ttlSeconds?: number;
  /** Wrong guesses allowed per code. Default 5. */
  maxAttempts?: number;
  /** Minimum time between two codes for the same phone + purpose. Default 0 (off). */
  cooldownSeconds?: number;
  /** How the code is delivered. Usually `(to, text) => client.send({ to, text })`. */
  deliver?: (to: string, text: string) => Promise<unknown>;
  /** Message text. Default "Your verification code is {code}. It expires in {minutes} minutes." */
  message?: (code: string, ttlMinutes: number, purpose: string) => string;
  /** For tests. */
  now?: () => Date;
}

export interface IssuedOtp {
  id: string;
  phone: string;
  purpose: string;
  expiresAt: Date;
}

/**
 * App-side OTP: the code is generated here, stored hashed and verified here.
 * Works with any SMS provider, because the provider only delivers the text.
 */
export class OtpManager {
  private readonly o: Required<Omit<OtpManagerOptions, "deliver">> & Pick<OtpManagerOptions, "deliver">;

  constructor(options: OtpManagerOptions) {
    if (!options.secret || options.secret.length < 16) {
      throw new OtpError("invalid_config", "OtpManager needs a secret of at least 16 characters.");
    }
    const length = options.length ?? 6;
    if (length < 4 || length > 8) throw new OtpError("invalid_config", "OTP length must be between 4 and 8.");
    this.o = {
      store: options.store,
      secret: options.secret,
      length,
      ttlSeconds: options.ttlSeconds ?? 300,
      maxAttempts: options.maxAttempts ?? 5,
      cooldownSeconds: options.cooldownSeconds ?? 0,
      deliver: options.deliver,
      message:
        options.message ??
        ((code, minutes) => `Your verification code is ${code}. It expires in ${minutes} minutes. Do not share it.`),
      now: options.now ?? (() => new Date()),
    };
  }

  /** Create a code and return it, for custom delivery. Prefer `send()`. */
  async generate(phone: string, purpose: string): Promise<IssuedOtp & { code: string }> {
    const normalized = normalizeEthiopianPhone(phone);
    const now = this.o.now();

    if (this.o.cooldownSeconds > 0) {
      const latest = await this.o.store.findLatest(normalized, purpose);
      if (latest) {
        const elapsed = (now.getTime() - latest.createdAt.getTime()) / 1000;
        if (elapsed < this.o.cooldownSeconds) {
          const wait = Math.ceil(this.o.cooldownSeconds - elapsed);
          throw new OtpError("cooldown", `Please wait ${wait}s before requesting a new code.`, wait);
        }
      }
    }

    const code = randomInt(0, 10 ** this.o.length).toString().padStart(this.o.length, "0");
    const record: OtpRecord = {
      id: randomUUID(),
      phone: normalized,
      purpose,
      codeHash: this.hash(code, normalized, purpose),
      attempts: 0,
      maxAttempts: this.o.maxAttempts,
      expiresAt: new Date(now.getTime() + this.o.ttlSeconds * 1000),
      createdAt: now,
      usedAt: null,
    };
    // One live code per phone + purpose.
    await this.o.store.invalidate(normalized, purpose);
    await this.o.store.create(record);
    return { id: record.id, phone: normalized, purpose, expiresAt: record.expiresAt, code };
  }

  /** Create a code and deliver it with `deliver`. The code is not returned. */
  async send(phone: string, purpose: string): Promise<IssuedOtp> {
    if (!this.o.deliver) {
      throw new OtpError("invalid_config", "OtpManager.send() needs a `deliver` function.");
    }
    const { code, ...issued } = await this.generate(phone, purpose);
    const minutes = Math.max(1, Math.round(this.o.ttlSeconds / 60));
    try {
      await this.o.deliver(issued.phone, this.o.message(code, minutes, purpose));
    } catch (err) {
      // An undelivered code must not stay valid.
      await this.o.store.invalidate(issued.phone, purpose);
      throw err;
    }
    return issued;
  }

  async verify(phone: string, purpose: string, code: string): Promise<OtpVerifyResult> {
    let normalized: string;
    try {
      normalized = normalizeEthiopianPhone(phone);
    } catch {
      return { valid: false, reason: "not_found" };
    }
    const record = await this.o.store.findLatest(normalized, purpose);
    if (!record) return { valid: false, reason: "not_found" };
    if (record.usedAt) return { valid: false, reason: "used" };
    if (record.expiresAt.getTime() <= this.o.now().getTime()) return { valid: false, reason: "expired" };
    if (record.attempts >= record.maxAttempts) return { valid: false, reason: "too_many_attempts", attemptsLeft: 0 };

    // Count the attempt BEFORE comparing. With an atomic increment in the store,
    // parallel requests cannot test more than maxAttempts codes between them.
    const attempts = await this.o.store.incrementAttempts(record.id);
    if (attempts > record.maxAttempts) return { valid: false, reason: "too_many_attempts", attemptsLeft: 0 };

    const expected = Buffer.from(record.codeHash, "hex");
    const given = Buffer.from(this.hash(String(code ?? "").trim().slice(0, 32), normalized, purpose), "hex");
    const match = expected.length === given.length && timingSafeEqual(expected, given);

    if (!match) {
      const left = Math.max(0, record.maxAttempts - attempts);
      return left > 0
        ? { valid: false, reason: "invalid_code", attemptsLeft: left }
        : { valid: false, reason: "too_many_attempts", attemptsLeft: 0 };
    }

    const usedAt = this.o.now();
    // A store may return false when another request used the code first.
    if ((await this.o.store.markUsed(record.id, usedAt)) === false) return { valid: false, reason: "used" };
    return { valid: true, record: { ...record, attempts, usedAt } };
  }

  private hash(code: string, phone: string, purpose: string): string {
    // Phone and purpose are part of the MAC, so a hash cannot be reused for another number or purpose.
    return createHmac("sha256", this.o.secret).update(`${phone}|${purpose}|${code}`).digest("hex");
  }
}
