# Changelog

## 0.1.2

- Fix: bulk results (`sendBulk` / `sendMany`) now fall back to each row's array position when a provider omits or returns an invalid `index`, instead of emitting `NaN` and losing the recipient mapping (GeezSMS, IconicSMS).
- Use static `license` and `types` badges so they never show "package not found" during an npm cache gap.
- Add an npm provenance release workflow (`.github/workflows/release.yml`): tagging `v*` publishes to npm with a signed provenance attestation.

## 0.1.1

Security and performance fixes. Upgrading from 0.1.0 is recommended; no code changes are needed.

- OTP: each guess is counted before it is checked, so parallel requests cannot exceed `maxAttempts`; a code can be used only once even under parallel requests (`OtpStore.markUsed` may return `false`).
- OTP: `sms.otp` cooldown defaults to 60 s to limit SMS-pumping abuse (`cooldownSeconds: 0` turns it off).
- Secrets are removed from parsed provider responses (`raw`), not only from the text.
- Non-https base URLs are refused (except localhost).
- Webhook secret comparison no longer reveals the secret length.
- Settings (`config()`) are loaded once per operation instead of up to 4 times; with `cacheMs`, parallel sends share one load and failed loads are not cached.
- `MemoryOtpStore` is indexed by phone + purpose and prunes itself.

## 0.1.0

First release.

- **`createSms()`**: the simple entry point. Zero config with environment variables (many common names accepted), `{ provider, apiKey }` shorthand, or a `config()` loader for settings from a database; layers env → options → `config()`, read on every call (optional `cacheMs` + `refresh()`).
- `sms.send(to, text, { vars, sender, callbackUrl, provider })`, `sms.sendMany(...)` (IconicSMS lists over 1000 split automatically), `sms.balance()`, `sms.status()`, `sms.use()`, `sms.provider()`, `sms.parseWebhook()` (auto-detects the provider).
- `sms.otp.send / verify / generate`: app-side OTP through the active provider, no extra setup.
- Provider name aliases (`AfroSMS`, `GeezSMS`, `IconicSMS`, `1`/`2`/`3`), global `sender`, `SMS_FALLBACK`.
- `parseDeliveryReport`, `normalizeProviderName`, `settingsFromEnv`, `fillVars`.
- Full documentation in `README.md`.
- Providers: AfroMessage (`afro`), GeezSMS (`geez`), IconicSMS (`iconic`) with send, bulk, balance (Geez, Iconic) and provider OTP.
- IconicSMS async bulk with `Idempotency-Key`, batch status, contact list, pause / resume / cancel.
- `createSmsClient`: runtime active provider, optional fallback that never risks a duplicate SMS, hooks.
- `SmsError` with one set of error codes; `deliveryUncertain` and `retryable` flags.
- Transport: timeouts, connect-only retries, secret redaction, `onHttp` hook.
- `OtpManager` (HMAC-hashed codes, expiry, attempts, cooldown) with `OtpStore` interface and `MemoryOtpStore`.
- Delivery report parsers for IconicSMS, GeezSMS and AfroMessage; `shouldReplaceStatus`, `verifyWebhookSecret`.
- `normalizeEthiopianPhone`, `isValidEthiopianMobile`, `countSegments`.
- Response parsing confirmed against the live AfroMessage, GeezSMS and IconicSMS APIs.
- Live tests (`npm run test:live`, reads `.env`) are separate from `npm test`.
