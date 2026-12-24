---
title: OTP
nav_order: 5
layout: default
---

`sms.otp` generates a code, texts it through the active provider, and verifies what the user types. It works the same with all three providers.

```ts
// 1. user asks for a code
await sms.otp.send("0911223344", "login");

// 2. user types the code
const result = await sms.otp.verify("0911223344", "482913", "login");

if (result.valid) {
  // log the user in
} else {
  // result.reason: "invalid_code" | "expired" | "used" | "too_many_attempts" | "not_found"
  // result.attemptsLeft: number (for "invalid_code")
}
```

The `purpose` (`"login"`, `"password_reset"`, `"phone_change"`, …) keeps codes for different actions apart. It defaults to `"default"`.

## What it does for you

- Codes come from `crypto.randomInt`: 6 digits by default.
- Only an **HMAC-SHA256 hash** is stored, never the code itself.
- Codes expire (5 minutes by default) and allow a limited number of wrong guesses (5 by default).
- One live code per phone + purpose. Requesting a new code replaces the old one.
- If the SMS cannot be sent, the code is removed and the error is thrown.
- A used code cannot be used again, even by two requests at the same moment.
- Each guess is counted **before** it is checked, so firing many guesses in parallel still allows only `maxAttempts`.
- A new code for the same phone + purpose can be requested only every 60 seconds by default, which limits SMS-pumping abuse (attackers triggering paid SMS).
- Phone numbers are normalized, so `0911…` and `+251911…` match.

`otp.send` returns `{ id, phone, purpose, expiresAt }` and **never** the code, so it cannot leak into an API response by accident.

## OTP options

```ts
const sms = createSms({
  otp: {
    length: 6,             // 4–8 digits (default 6)
    ttlSeconds: 300,       // lifetime (default 5 minutes)
    maxAttempts: 5,        // wrong guesses per code (default 5)
    cooldownSeconds: 60,   // minimum wait before another code for the same phone + purpose (default 60, 0 = off)
    message: "Your MyShop code is {code}. It expires in {minutes} minutes.",
    secret: process.env.SMS_OTP_SECRET, // HMAC key, see below
    store: myDatabaseStore,              // see below (default: in memory)
  },
});
```

`message` can be a string with `{code}`, `{minutes}` and `{purpose}`, or a function:

```ts
message: (code, minutes, purpose) =>
  purpose === "password_reset"
    ? `Password reset code: ${code}. Valid for ${minutes} min.`
    : `Your login code is ${code}.`,
```

The default message is `Your verification code is {code}. It expires in {minutes} minutes. Do not share it.`

### Cooldown

With `cooldownSeconds`, asking again too soon throws `OtpError` with `code: "cooldown"`:

```ts
import { OtpError } from "ethio-sms-hub";

try {
  await sms.otp.send(phone, "login");
} catch (e) {
  if (e instanceof OtpError && e.code === "cooldown") {
    return res.status(429).json({ retryAfter: e.retryAfterSeconds });
  }
  throw e;
}
```

## Storage

By default codes are kept **in memory**. That is fine for development and for a single server process, but codes are lost on restart and are not shared between servers.

For production, store codes in your database by implementing `OtpStore` (5 small functions), and set a fixed secret.

### The secret

The secret is the key for hashing codes. With the memory store a random secret is generated for you. With your own store you **must** set one (`otp.secret` or `SMS_OTP_SECRET`, at least 16 characters), so that codes created before a restart can still be verified. Keep it out of the database.

```bash
# generate one
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Table

```sql
CREATE TABLE otp_codes (
  id            TEXT PRIMARY KEY,
  phone         TEXT NOT NULL,          -- 2519XXXXXXXX
  purpose       TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL,
  expires_at    TIMESTAMP NOT NULL,
  created_at    TIMESTAMP NOT NULL,
  used_at       TIMESTAMP NULL
);
CREATE INDEX otp_codes_lookup ON otp_codes (phone, purpose, created_at);
```

Two rules keep a database store safe under parallel requests:

- `incrementAttempts` must be **atomic** (`attempts = attempts + 1 … RETURNING attempts`, never read-then-write).
- `markUsed` should only update an unused row and return `false` when nothing changed, so one code cannot log in twice.

The examples below follow both.

### Store (plain SQL with `pg`)

```ts
import type { OtpStore, OtpRecord } from "ethio-sms-hub";

const toRecord = (r: any): OtpRecord => ({
  id: r.id, phone: r.phone, purpose: r.purpose, codeHash: r.code_hash,
  attempts: r.attempts, maxAttempts: r.max_attempts,
  expiresAt: r.expires_at, createdAt: r.created_at, usedAt: r.used_at,
});

export const otpStore: OtpStore = {
  async create(r) {
    await pool.query(
      `INSERT INTO otp_codes (id, phone, purpose, code_hash, attempts, max_attempts, expires_at, created_at, used_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [r.id, r.phone, r.purpose, r.codeHash, r.attempts, r.maxAttempts, r.expiresAt, r.createdAt, r.usedAt],
    );
  },
  async findLatest(phone, purpose) {
    const { rows } = await pool.query(
      `SELECT * FROM otp_codes WHERE phone=$1 AND purpose=$2 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [phone, purpose],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  },
  async incrementAttempts(id) {
    const { rows } = await pool.query(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1 RETURNING attempts`, [id]);
    return rows[0].attempts;
  },
  async markUsed(id, at) {
    const r = await pool.query(`UPDATE otp_codes SET used_at=$2 WHERE id=$1 AND used_at IS NULL`, [id, at]);
    return r.rowCount === 1; // false: another request used the code first
  },
  async invalidate(phone, purpose) {
    await pool.query(`DELETE FROM otp_codes WHERE phone=$1 AND purpose=$2 AND used_at IS NULL`, [phone, purpose]);
  },
};

const sms = createSms({ otp: { store: otpStore } }); // secret from SMS_OTP_SECRET
```

### Store with Drizzle

```ts
import { and, desc, eq, isNull, sql } from "drizzle-orm";

export const otpStore: OtpStore = {
  create: async (r) => { await db.insert(otpCodes).values(r); },
  findLatest: async (phone, purpose) =>
    (await db.query.otpCodes.findFirst({
      where: and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt)),
      orderBy: desc(otpCodes.createdAt),
    })) ?? null,
  incrementAttempts: async (id) => {
    const [row] = await db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(eq(otpCodes.id, id)).returning();
    return row!.attempts;
  },
  markUsed: async (id, at) =>
    (await db.update(otpCodes).set({ usedAt: at })
      .where(and(eq(otpCodes.id, id), isNull(otpCodes.usedAt))).returning()).length === 1,
  invalidate: async (phone, purpose) => {
    await db.delete(otpCodes).where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt)));
  },
};
```

### Store with Prisma

```ts
export const otpStore: OtpStore = {
  create: async (r) => { await prisma.otpCode.create({ data: r }); },
  findLatest: (phone, purpose) =>
    prisma.otpCode.findFirst({ where: { phone, purpose, usedAt: null }, orderBy: { createdAt: "desc" } }),
  incrementAttempts: async (id) =>
    (await prisma.otpCode.update({ where: { id }, data: { attempts: { increment: 1 } } })).attempts,
  markUsed: async (id, at) =>
    (await prisma.otpCode.updateMany({ where: { id, usedAt: null }, data: { usedAt: at } })).count === 1,
  invalidate: async (phone, purpose) => { await prisma.otpCode.deleteMany({ where: { phone, purpose, usedAt: null } }); },
};
```

Remove old rows now and then, for example `DELETE FROM otp_codes WHERE expires_at < now() - interval '1 day'`. The memory store has `prune()` for this.

## Sending the code another way

`otp.generate` creates and stores a code without sending it. Use it for email, voice or a messaging app:

```ts
const { code, expiresAt } = await sms.otp.generate("0911223344", "login");
await mailer.send(user.email, `Your code is ${code}`);
// later: sms.otp.verify("0911223344", input, "login")
```

## Standalone `OtpManager`

`sms.otp` is built on `OtpManager`. Use it directly to deliver through something other than `sms.send`:

```ts
import { OtpManager, MemoryOtpStore } from "ethio-sms-hub";

const otp = new OtpManager({
  store: new MemoryOtpStore(),
  secret: process.env.SMS_OTP_SECRET!,
  deliver: (to, text) => whatsapp.send(to, text),
});
await otp.send(phone, "login");
await otp.verify(phone, "login", code);   // note: purpose before code here
```

## Codes generated by the provider

AfroMessage, GeezSMS and IconicSMS can also generate codes themselves. The app-side `sms.otp` above is recommended because it works identically on every provider and lets you switch providers freely. If you need the provider's OTP, see [Providers](providers.html#provider-generated-otp).

## Security checklist

- Never return the code in an API response, and never log it.
- Rate-limit the "send code" endpoint per IP and per phone (`cooldownSeconds` covers the per-phone part).
- Keep `maxAttempts` low (3–5).
- Use different `purpose` values for different actions.
- Use a persistent store and a fixed `SMS_OTP_SECRET` when running more than one server.

---
