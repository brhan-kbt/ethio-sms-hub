// ── createSms(): the simple, dynamic entry point ─────────────────────────────
//
//   const sms = createSms();                         // keys from environment variables
//   await sms.send("0911223344", "Hello");
//
// Settings are resolved on every call from three layers (later wins):
//   1. environment variables   2. options passed to createSms   3. options.config() loader
// so keys, sender names and the active provider can change at runtime.

import { randomBytes } from "node:crypto";
import { canFallback, type SmsClientHooks } from "./client";
import { SmsError } from "./errors";
import { MemoryOtpStore, type OtpStore } from "./otp/stores";
import { OtpError, OtpManager, type IssuedOtp, type OtpVerifyResult } from "./otp/manager";
import { AfroProvider, type AfroConfig } from "./providers/afro";
import { GeezProvider, type GeezConfig } from "./providers/geez";
import { IconicProvider, ICONIC_MAX_SYNC_BULK, type IconicConfig } from "./providers/iconic";
import type { SmsProvider } from "./providers/provider";
import { resolveConfig, type TransportOptions } from "./transport";
import { parseDeliveryReport } from "./webhooks/parsers";
import type {
  Balance,
  BulkMessage,
  BulkRecipient,
  BulkResult,
  ConfigSource,
  DeliveryReport,
  MaybePromise,
  ProviderCapabilities,
  ProviderName,
  SendMessage,
  SendResult,
} from "./types";

export const PROVIDER_NAMES: readonly ProviderName[] = ["afro", "geez", "iconic"];

/** "afro" | "geez" | "iconic", or an alias such as "AfroSMS", "afromessage", "GEEZ", "IconicSMS", "1"/"2"/"3". */
export type ProviderInput = ProviderName | (string & {});

/** Settings a `config()` loader can return. Every field is optional. */
export interface SmsSettings {
  /** Active provider. */
  provider?: ProviderInput | null;
  /** Providers to try when the active one fails safely. */
  fallback?: ProviderInput[] | string | null;
  /** Default sender name / short code for every provider. */
  sender?: string | null;
  afro?: Partial<AfroConfig> | null;
  geez?: Partial<GeezConfig> | null;
  iconic?: Partial<IconicConfig> | null;
}

export interface SmsOtpOptions {
  /** Where codes are kept. Default: in memory (single process). */
  store?: OtpStore;
  /** HMAC secret (≥ 16 chars). Default: SMS_OTP_SECRET, or a random one with the memory store. */
  secret?: string;
  /** Digits, 4–8. Default 6. */
  length?: number;
  /** Lifetime. Default 300 s. */
  ttlSeconds?: number;
  /** Wrong guesses per code. Default 5. */
  maxAttempts?: number;
  /** Minimum seconds between codes for one phone + purpose. Default 60 (limits SMS-pumping abuse); 0 turns it off. */
  cooldownSeconds?: number;
  /** Message text. Default: "Your verification code is {code}. It expires in {minutes} minutes. …" */
  message?: string | ((code: string, minutes: number, purpose: string) => string);
}

export interface SmsOptions {
  /** Active provider (name or alias), or a function returning it on every send. */
  provider?: ProviderInput | (() => MaybePromise<ProviderInput | null | undefined>);
  /** Shorthand for a single provider: `createSms({ provider: "iconic", apiKey })`. */
  apiKey?: string;
  /** Default sender name / short code for every provider. */
  sender?: string;
  /** Provider settings: an object, a function, or `false` to disable the provider. */
  afro?: ConfigSource<Partial<AfroConfig>> | false;
  geez?: ConfigSource<Partial<GeezConfig>> | false;
  iconic?: ConfigSource<Partial<IconicConfig>> | false;
  /** Providers to try, in order, when the active one fails without having taken the message. */
  fallback?: ProviderInput[];
  /** One loader for everything (e.g. a settings table). Called on every operation unless cached. */
  config?: () => MaybePromise<SmsSettings | null | undefined>;
  /** Cache resolved settings for this many ms. Default 0 (always fresh). */
  cacheMs?: number;
  /**
   * Read environment variables. Default true (process.env). Pass an object to
   * use other values, or false to ignore the environment.
   */
  env?: boolean | Record<string, string | undefined>;
  /** Timeouts, retries, custom fetch, HTTP logging. */
  http?: TransportOptions;
  /** App-side OTP settings for `sms.otp`. */
  otp?: SmsOtpOptions;
  hooks?: SmsClientHooks;
}

export interface SendOptions {
  sender?: string;
  callbackUrl?: string;
  /** Values for {placeholders} in the text: send(to, "Hi {name}", { vars: { name } }). */
  vars?: Record<string, string | number>;
  /** Send through this provider instead of the active one. */
  provider?: ProviderInput;
}

export interface SendManyOptions {
  sender?: string;
  callbackUrl?: string;
  campaign?: string;
  provider?: ProviderInput;
}

export interface ProviderStatus {
  provider: ProviderName;
  configured: boolean;
  active: boolean;
  capabilities: ProviderCapabilities;
  /** Only with status({ balance: true }) on providers that support it. */
  balance?: Balance;
  balanceError?: string;
}

interface Resolved {
  provider: ProviderName | null;
  fallback: ProviderName[];
  afro?: AfroConfig;
  geez?: GeezConfig;
  iconic?: IconicConfig;
}

// ── Provider names ───────────────────────────────────────────────────────────

const ALIASES: Record<string, ProviderName> = {
  afro: "afro",
  afrosms: "afro",
  afromessage: "afro",
  "1": "afro",
  geez: "geez",
  geezsms: "geez",
  "2": "geez",
  iconic: "iconic",
  iconicsms: "iconic",
  "3": "iconic",
};

/** Turn "AfroSMS", "GEEZ", "iconic-sms", "3" … into a ProviderName, or null. */
export function normalizeProviderName(input: unknown): ProviderName | null {
  if (input === null || input === undefined) return null;
  const key = String(input).toLowerCase().replace(/[^a-z0-9]/g, "");
  return ALIASES[key] ?? null;
}

function requireProviderName(input: unknown, where: string): ProviderName {
  const name = normalizeProviderName(input);
  if (!name) {
    throw new SmsError("validation_failed", `Unknown SMS provider "${String(input)}" in ${where}. Use afro, geez or iconic.`);
  }
  return name;
}

function toList(value: ProviderInput[] | string | null | undefined, where: string): ProviderName[] | undefined {
  if (value === null || value === undefined) return undefined;
  const items = Array.isArray(value) ? value : String(value).split(",");
  return items.map((s) => String(s).trim()).filter(Boolean).map((s) => requireProviderName(s, where));
}

// ── Environment ──────────────────────────────────────────────────────────────

const pick = (env: Record<string, string | undefined>, ...keys: string[]) => {
  for (const k of keys) {
    const v = env[k];
    if (v !== undefined && v.trim() !== "") return v.trim();
  }
  return undefined;
};

/** Settings from environment variables. Accepts the names used by common integrations. */
export function settingsFromEnv(env: Record<string, string | undefined>): SmsSettings {
  return {
    provider: pick(env, "SMS_PROVIDER", "SMS_MODE"),
    fallback: pick(env, "SMS_FALLBACK"),
    sender: pick(env, "SMS_SENDER"),
    afro: {
      apiKey: pick(env, "AFRO_API_KEY", "AFROMESSAGE_API_KEY", "AFRO_SMS_TOKEN", "AFRO_TOKEN")!,
      identifierId: pick(env, "AFRO_IDENTIFIER_ID", "AFROMESSAGE_IDENTIFIER_ID"),
      senderName: pick(env, "AFRO_SENDER_NAME", "AFROMESSAGE_SENDER_NAME"),
      baseUrl: pick(env, "AFRO_BASE_URL"),
      callbackUrl: pick(env, "AFRO_CALLBACK_URL"),
    },
    geez: {
      apiKey: pick(env, "GEEZSMS_API_KEY", "GEEZ_SMS_TOKEN", "GEEZSMS_TOKEN", "GEEZ_API_KEY")!,
      senderId: pick(env, "GEEZSMS_SENDER_ID", "GEEZ_SMS_SHORTCODE_ID", "GEEZSMS_SHORTCODE_ID"),
      baseUrl: pick(env, "GEEZSMS_BASE_URL", "GEEZ_SMS_BASE_URL"),
    },
    iconic: {
      apiKey: pick(env, "ICONIC_SMS_TOKEN", "ICONICSMS_API_KEY", "ICONIC_API_KEY", "ICONIC_SMS_API_KEY")!,
      senderId: pick(env, "ICONIC_SMS_SENDER_ID", "ICONICSMS_SENDER_ID"),
      baseUrl: pick(env, "ICONIC_SMS_BASE_URL", "ICONICSMS_BASE_URL"),
    },
  };
}

// Merge provider configs; empty strings / null / undefined never overwrite.
function mergeConfig<T extends object>(...layers: Array<Partial<T> | null | undefined>): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [k, v] of Object.entries(layer)) {
      if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) continue;
      out[k] = typeof v === "string" ? v.trim() : v;
    }
  }
  return out as Partial<T>;
}

// ── The client ───────────────────────────────────────────────────────────────

export class Sms {
  private readonly options: SmsOptions;
  private readonly env: Record<string, string | undefined>;
  private readonly instances: { afro: AfroProvider; geez: GeezProvider; iconic: IconicProvider };
  private override: ProviderName | null = null;
  private cache: { at: number; value: Resolved } | null = null;
  private loading: Promise<Resolved> | null = null;
  private otpManager: OtpManager | null = null;

  constructor(options: SmsOptions = {}) {
    this.options = options;
    const e = options.env ?? true;
    this.env =
      e === false
        ? {}
        : e === true
          ? typeof process !== "undefined" && process.env
            ? (process.env as Record<string, string | undefined>)
            : {}
          : e;
    const http = options.http ?? {};
    this.instances = {
      afro: new AfroProvider(() => this.providerConfig("afro"), http),
      geez: new GeezProvider(() => this.providerConfig("geez"), http),
      iconic: new IconicProvider(() => this.providerConfig("iconic"), http),
    };
  }

  // ── Sending ────────────────────────────────────────────────────────────────

  /**
   * Send one SMS through the active provider.
   *   send("0911223344", "Hello")
   *   send("0911223344", "Hi {name}", { vars: { name: "Abebe" }, sender: "MyShop" })
   *   send({ to, text, sender })
   */
  send(to: string, text: string, options?: SendOptions): Promise<SendResult>;
  send(message: SendMessage & { provider?: ProviderInput }): Promise<SendResult>;
  async send(
    toOrMessage: string | (SendMessage & { provider?: ProviderInput }),
    text?: string,
    options: SendOptions = {},
  ): Promise<SendResult> {
    const msg: SendMessage & { provider?: ProviderInput } =
      typeof toOrMessage === "string"
        ? {
            to: toOrMessage,
            text: fillVars(text ?? "", options.vars),
            sender: options.sender,
            callbackUrl: options.callbackUrl,
            provider: options.provider,
          }
        : toOrMessage;
    if (!msg.text) throw new SmsError("validation_failed", "Message text is empty.");

    const { provider, ...message } = msg;
    const result = await this.run("send", provider, (p) => p.send(message));
    await this.options.hooks?.onSent?.(result);
    return result;
  }

  /**
   * One text to many numbers. [[fname]] / [[lname]] are filled per recipient.
   * Large IconicSMS lists are split into requests of 1000 automatically.
   *   sendMany(["0911…", "0912…"], "Shop opens at 9")
   *   sendMany([{ to: "0911…", firstName: "Abebe" }], "Hi [[fname]]")
   */
  sendMany(recipients: Array<string | BulkRecipient>, text: string, options?: SendManyOptions): Promise<BulkResult>;
  sendMany(message: BulkMessage & { provider?: ProviderInput }): Promise<BulkResult>;
  async sendMany(
    recipientsOrMessage: Array<string | BulkRecipient> | (BulkMessage & { provider?: ProviderInput }),
    text?: string,
    options: SendManyOptions = {},
  ): Promise<BulkResult> {
    const msg: BulkMessage & { provider?: ProviderInput } = Array.isArray(recipientsOrMessage)
      ? { recipients: recipientsOrMessage, text: text ?? "", ...options }
      : recipientsOrMessage;
    if (!msg.text) throw new SmsError("validation_failed", "Message text is empty.");
    if (!msg.recipients?.length) throw new SmsError("validation_failed", "No recipients given.");

    const { provider, ...bulk } = msg;
    const result = await this.run("sendMany", provider, async (p) => {
      if (!p.sendBulk) throw new SmsError("unsupported", `${p.name} does not support bulk sending.`, { provider: p.name });
      const size = p.name === "iconic" ? ICONIC_MAX_SYNC_BULK : Infinity;
      if (bulk.recipients.length <= size) return p.sendBulk(bulk);
      return sendInChunks(p, bulk, size);
    });
    await this.options.hooks?.onBulkSent?.(result);
    return result;
  }

  /** Balance of the active provider (or the one named). */
  async balance(provider?: ProviderInput): Promise<Balance> {
    const r = await this.resolved();
    const name = provider ? requireProviderName(provider, "balance()") : this.pick(r);
    const p = this.make(name, r);
    return p.getBalance ? p.getBalance() : this.unsupported(name, "balance lookup");
  }

  // ── OTP (app-side: generated, hashed and verified here; any provider delivers it) ──

  readonly otp = {
    /** Create a code and text it. Returns { id, phone, purpose, expiresAt } (never the code). */
    send: (phone: string, purpose = "default"): Promise<IssuedOtp> => this.otpm().send(phone, purpose),
    /** Check a code. { valid: true } or { valid: false, reason, attemptsLeft? }. */
    verify: (phone: string, code: string, purpose = "default"): Promise<OtpVerifyResult> =>
      this.otpm().verify(phone, purpose, code),
    /** Create a code without sending it (to deliver it another way). */
    generate: (phone: string, purpose = "default") => this.otpm().generate(phone, purpose),
  };

  // ── Runtime control & info ─────────────────────────────────────────────────

  /** Force a provider for this process (overrides every other setting). `use(null)` undoes it. */
  use(provider: ProviderInput | null): this {
    this.override = provider === null ? null : requireProviderName(provider, "use()");
    return this;
  }

  /** The provider that will send next. */
  async active(): Promise<ProviderName> {
    return this.pick(await this.resolved());
  }

  /** A provider object, for provider-only features (e.g. IconicSMS async bulk, AfroMessage OTP). */
  provider(name: "afro"): AfroProvider;
  provider(name: "geez"): GeezProvider;
  provider(name: "iconic"): IconicProvider;
  provider(name: ProviderInput): SmsProvider;
  provider(name: ProviderInput): SmsProvider {
    return this.instances[requireProviderName(name, "provider()")];
  }

  /** Which providers are configured / active, their features, optionally their balance. */
  async status(options: { balance?: boolean } = {}): Promise<ProviderStatus[]> {
    const r = await this.resolved();
    return Promise.all(
      PROVIDER_NAMES.map(async (name) => {
        const p = this.make(name, r);
        const s: ProviderStatus = {
          provider: name,
          configured: !!r[name]?.apiKey,
          active: r.provider === name,
          capabilities: p.capabilities,
        };
        if (options.balance && s.configured && p.getBalance) {
          try {
            s.balance = await p.getBalance();
          } catch (e) {
            s.balanceError = e instanceof Error ? e.message : String(e);
          }
        }
        return s;
      }),
    );
  }

  /** Normalize a delivery report / webhook body from any provider (auto-detected). */
  parseWebhook(body: unknown, provider?: ProviderInput): DeliveryReport | null {
    return parseDeliveryReport(body, provider ? requireProviderName(provider, "parseWebhook()") : undefined);
  }

  /** Drop cached settings (with cacheMs) so the next call reloads them. */
  refresh(): this {
    this.cache = null;
    return this;
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  // Settings are loaded once per operation (send, sendMany, balance, status) and,
  // with cacheMs, shared between operations; concurrent loads are merged.
  private async resolved(): Promise<Resolved> {
    const ttl = this.options.cacheMs ?? 0;
    if (ttl > 0 && this.cache && Date.now() - this.cache.at < ttl) return this.applyOverride(this.cache.value);
    if (ttl > 0) {
      this.loading ??= this.load().finally(() => (this.loading = null));
      const value = await this.loading;
      this.cache = { at: Date.now(), value };
      return this.applyOverride(value);
    }
    return this.applyOverride(await this.load());
  }

  private async load(): Promise<Resolved> {
    const o = this.options;
    const envLayer = settingsFromEnv(this.env);
    let dynamic: SmsSettings = {};
    if (o.config) {
      try {
        dynamic = (await o.config()) ?? {};
      } catch (err) {
        throw new SmsError("not_configured", "SMS config() loader failed.", { cause: err });
      }
    }

    const staticCfg = async <T>(src: ConfigSource<Partial<T>> | false | undefined): Promise<Partial<T> | null> =>
      src === undefined || src === false ? null : resolveConfig(src);

    const shorthand = o.apiKey ? normalizeProviderName(typeof o.provider === "function" ? null : o.provider) : null;
    if (o.apiKey && !shorthand) {
      throw new SmsError("validation_failed", 'createSms({ apiKey }) needs a provider name: { provider: "iconic", apiKey }.');
    }

    const value: Resolved = { provider: null, fallback: [] };
    const sender = firstText(dynamic.sender, o.sender, envLayer.sender);

    for (const name of PROVIDER_NAMES) {
      if (o[name] === false) continue;
      const merged = mergeConfig<any>(
        envLayer[name],
        shorthand === name ? { apiKey: o.apiKey } : null,
        await staticCfg<any>(o[name]),
        dynamic[name],
      );
      if (sender) {
        if (name === "afro") merged.senderName ??= sender;
        else merged.senderId ??= sender;
      }
      if (merged.apiKey) (value as any)[name] = merged;
    }

    // Active provider: options.provider > config().provider > SMS_PROVIDER > first configured.
    const optionProvider = typeof o.provider === "function" ? await o.provider() : o.provider;
    const chosen = firstText(optionProvider, dynamic.provider, envLayer.provider);
    if (chosen) value.provider = requireProviderName(chosen, "provider setting");
    else value.provider = PROVIDER_NAMES.find((n) => value[n]) ?? null;

    value.fallback =
      toList(o.fallback, "fallback") ?? toList(dynamic.fallback, "fallback") ?? toList(envLayer.fallback, "SMS_FALLBACK") ?? [];

    return value;
  }

  private applyOverride(r: Resolved): Resolved {
    return this.override ? { ...r, provider: this.override } : r;
  }

  /** For provider(name): resolves settings on each call, so it always sees the current values. */
  private async providerConfig(name: ProviderName): Promise<any> {
    const r = await this.resolved();
    return r[name] ?? { apiKey: "" }; // missing key → provider throws not_configured
  }

  /** A provider bound to already-resolved settings (no further config() calls). */
  private make(name: ProviderName, r: Resolved): SmsProvider {
    const cfg: any = r[name] ?? { apiKey: "" };
    const http = this.options.http ?? {};
    if (name === "afro") return new AfroProvider(cfg, http);
    if (name === "geez") return new GeezProvider(cfg, http);
    return new IconicProvider(cfg, http);
  }

  private pick(r: Resolved): ProviderName {
    if (r.provider) return r.provider;
    throw new SmsError(
      "not_configured",
      "No SMS provider is configured. Set an API key, e.g. ICONIC_SMS_TOKEN, GEEZSMS_API_KEY or AFRO_API_KEY, " +
        "or pass { provider, apiKey } to createSms().",
    );
  }

  private async run<T>(operation: string, forced: ProviderInput | undefined, fn: (p: SmsProvider) => Promise<T>): Promise<T> {
    const r = await this.resolved();
    const first = forced ? requireProviderName(forced, `${operation}()`) : this.pick(r);
    const order = forced ? [first] : [first, ...r.fallback.filter((n) => n !== first && r[n])];

    let last: unknown;
    for (let i = 0; i < order.length; i++) {
      const name = order[i]!;
      try {
        return await fn(this.make(name, r));
      } catch (err) {
        const error =
          err instanceof SmsError
            ? err
            : new SmsError("provider_error", (err as Error)?.message ?? String(err), {
                provider: name,
                deliveryUncertain: true,
                cause: err,
              });
        last = error;
        await this.options.hooks?.onError?.(error, { provider: name, operation });
        const next = order[i + 1];
        if (!next || !canFallback(error)) throw error;
        await this.options.hooks?.onFallback?.({ from: name, to: next, error });
      }
    }
    throw last;
  }

  private otpm(): OtpManager {
    if (this.otpManager) return this.otpManager;
    const o = this.options.otp ?? {};
    const custom = !!o.store;
    const secret = o.secret ?? this.env.SMS_OTP_SECRET ?? (custom ? undefined : randomBytes(32).toString("hex"));
    if (!secret) {
      throw new OtpError(
        "invalid_config",
        "Set otp.secret (or SMS_OTP_SECRET) when using a persistent OTP store, so codes survive restarts.",
      );
    }
    const message = o.message;
    this.otpManager = new OtpManager({
      store: o.store ?? new MemoryOtpStore(),
      secret,
      length: o.length,
      ttlSeconds: o.ttlSeconds,
      maxAttempts: o.maxAttempts,
      cooldownSeconds: o.cooldownSeconds ?? 60,
      deliver: (to, text) => this.send(to, text),
      message:
        typeof message === "string"
          ? (code, minutes, purpose) => fillVars(message, { code, minutes, purpose })
          : message,
    });
    return this.otpManager;
  }

  private unsupported(name: ProviderName, what: string): never {
    throw new SmsError("unsupported", `${name} does not support ${what}.`, { provider: name });
  }
}

function firstText(...values: Array<unknown>): string | undefined {
  for (const v of values) if (v !== null && v !== undefined && String(v).trim() !== "") return String(v).trim();
  return undefined;
}

/** Replace {name} placeholders. Unknown placeholders are left as they are. */
export function fillVars(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

async function sendInChunks(p: SmsProvider, bulk: BulkMessage, size: number): Promise<BulkResult> {
  const merged: BulkResult = { provider: p.name, batchId: null, accepted: [], rejected: [], raw: [] };
  let cost = 0;
  let hasCost = false;
  for (let start = 0; start < bulk.recipients.length; start += size) {
    const part = await p.sendBulk!({ ...bulk, recipients: bulk.recipients.slice(start, start + size) });
    merged.batchId ??= part.batchId;
    merged.accepted.push(...part.accepted.map((a) => ({ ...a, index: a.index + start })));
    merged.rejected.push(...part.rejected.map((r) => ({ ...r, index: r.index + start })));
    (merged.raw as unknown[]).push(part.raw);
    if (part.cost !== undefined) {
      cost += part.cost;
      hasCost = true;
    }
    merged.currency ??= part.currency;
  }
  if (hasCost) merged.cost = cost;
  return merged;
}

/** Create an SMS client. With no options, keys are read from environment variables. */
export function createSms(options: SmsOptions = {}): Sms {
  return new Sms(options);
}
