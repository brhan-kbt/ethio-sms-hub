import { SmsError } from "./errors";
import type { SmsProvider } from "./providers/provider";
import type {
  Balance,
  BulkMessage,
  BulkResult,
  MaybePromise,
  ProviderCapabilities,
  ProviderName,
  SendMessage,
  SendResult,
} from "./types";

export type ProviderMap = Partial<Record<ProviderName, SmsProvider>>;

export interface SmsClientHooks {
  onSent?: (result: SendResult) => void | Promise<void>;
  onBulkSent?: (result: BulkResult) => void | Promise<void>;
  onError?: (error: SmsError, context: { provider: ProviderName; operation: string }) => void | Promise<void>;
  onFallback?: (event: { from: ProviderName; to: ProviderName; error: SmsError }) => void | Promise<void>;
}

export interface SmsClientOptions<P extends ProviderMap> {
  providers: P;
  /**
   * The provider that sends everything: a name, or a function returning one
   * (e.g. read from a settings table on every send). When it returns
   * null/undefined, `defaultProvider` is used.
   */
  active?: (keyof P & ProviderName) | (() => MaybePromise<ProviderName | null | undefined>);
  /** Used when `active` gives nothing. Defaults to the first provider given. */
  defaultProvider?: keyof P & ProviderName;
  /**
   * Providers to try, in order, when the active one fails *safely* (see
   * `canFallback`). Empty by default: one provider, no fallback.
   */
  fallback?: Array<keyof P & ProviderName>;
  hooks?: SmsClientHooks;
}

/** Errors after which another provider can be tried without risking a duplicate SMS. */
export function canFallback(error: unknown): boolean {
  if (!(error instanceof SmsError)) return false;
  if (error.deliveryUncertain) return false;
  // These fail the same way on every provider.
  if (error.code === "invalid_recipient" || error.code === "message_too_long") return false;
  return true;
}

export class SmsClient<P extends ProviderMap> {
  private readonly providers: P;
  private readonly opts: SmsClientOptions<P>;

  constructor(options: SmsClientOptions<P>) {
    const names = Object.keys(options.providers) as ProviderName[];
    if (names.length === 0) throw new SmsError("not_configured", "createSmsClient needs at least one provider.");
    this.providers = options.providers;
    this.opts = options;
  }

  /** A specific provider, for provider-only features (e.g. IconicSMS async bulk). */
  via<K extends keyof P & ProviderName>(name: K): NonNullable<P[K]> {
    const p = this.providers[name];
    if (!p) throw new SmsError("not_configured", `Provider "${String(name)}" is not registered.`);
    return p as NonNullable<P[K]>;
  }

  /** Name of the provider that will be used now. */
  async activeProvider(): Promise<ProviderName> {
    const a = this.opts.active;
    let name: ProviderName | null | undefined = typeof a === "function" ? await a() : a;
    if (!name || !this.providers[name]) {
      if (name && !this.providers[name]) {
        throw new SmsError("not_configured", `Active provider "${name}" is not registered.`);
      }
      name = this.opts.defaultProvider ?? (Object.keys(this.providers)[0] as ProviderName);
    }
    return name;
  }

  async capabilities(name?: ProviderName): Promise<ProviderCapabilities> {
    return this.get(name ?? (await this.activeProvider())).capabilities;
  }

  /** Send one SMS through the active provider (and fallbacks, if configured). */
  async send(message: SendMessage): Promise<SendResult> {
    const result = await this.withFallback("send", (p) => p.send(message));
    await this.opts.hooks?.onSent?.(result);
    return result;
  }

  /** Bulk send through the active provider. */
  async sendBulk(message: BulkMessage): Promise<BulkResult> {
    const result = await this.withFallback("sendBulk", (p) => {
      if (!p.sendBulk) throw new SmsError("unsupported", `${p.name} does not support bulk sending.`, { provider: p.name });
      return p.sendBulk(message);
    });
    await this.opts.hooks?.onBulkSent?.(result);
    return result;
  }

  /** Balance of the active provider, or of the provider named. */
  async getBalance(name?: ProviderName): Promise<Balance> {
    const p = this.get(name ?? (await this.activeProvider()));
    if (!p.getBalance) throw new SmsError("unsupported", `${p.name} does not support balance lookup.`, { provider: p.name });
    return p.getBalance();
  }

  private get(name: ProviderName): SmsProvider {
    const p = this.providers[name];
    if (!p) throw new SmsError("not_configured", `Provider "${name}" is not registered.`);
    return p;
  }

  private async withFallback<T>(operation: string, run: (p: SmsProvider) => Promise<T>): Promise<T> {
    const first = await this.activeProvider();
    const order = [first, ...((this.opts.fallback ?? []) as ProviderName[]).filter((n) => n !== first)];

    let lastError: unknown;
    for (let i = 0; i < order.length; i++) {
      const name = order[i]!;
      const provider = this.providers[name];
      if (!provider) continue;
      try {
        return await run(provider);
      } catch (err) {
        const error =
          err instanceof SmsError
            ? err
            : new SmsError("provider_error", (err as Error)?.message ?? String(err), {
                provider: name,
                deliveryUncertain: true,
                cause: err,
              });
        lastError = error;
        await this.opts.hooks?.onError?.(error, { provider: name, operation });

        const next = order[i + 1];
        if (!next || !canFallback(error)) throw error;
        await this.opts.hooks?.onFallback?.({ from: name, to: next, error });
      }
    }
    throw lastError;
  }
}

export function createSmsClient<P extends ProviderMap>(options: SmsClientOptions<P>): SmsClient<P> {
  return new SmsClient(options);
}
