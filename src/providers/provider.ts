import { SmsError } from "../errors";
import { httpRequest, resolveConfig, type HttpRequest, type HttpResponse, type TransportOptions } from "../transport";
import type {
  Balance,
  BulkMessage,
  BulkRecipient,
  BulkResult,
  ConfigSource,
  NativeOtpOptions,
  NativeOtpResult,
  NativeOtpVerifyResult,
  ProviderCapabilities,
  ProviderName,
  SendMessage,
  SendResult,
} from "../types";

/** Every adapter implements this. Optional methods follow `capabilities`. */
export interface SmsProvider {
  readonly name: ProviderName;
  readonly capabilities: ProviderCapabilities;
  send(message: SendMessage): Promise<SendResult>;
  sendBulk?(message: BulkMessage): Promise<BulkResult>;
  getBalance?(): Promise<Balance>;
  sendNativeOtp?(to: string, options?: NativeOtpOptions): Promise<NativeOtpResult>;
  verifyNativeOtp?(to: string, verificationId: string, code: string): Promise<NativeOtpVerifyResult>;
  /** True when the required config (API key) is present. Makes no request. */
  isConfigured(): Promise<boolean>;
}

export interface BaseConfig {
  apiKey: string;
  baseUrl?: string;
}

export abstract class BaseProvider<C extends BaseConfig> {
  abstract readonly name: ProviderName;

  constructor(
    protected readonly configSource: ConfigSource<C>,
    protected readonly options: TransportOptions = {},
  ) {}

  async isConfigured(): Promise<boolean> {
    try {
      const cfg = await resolveConfig(this.configSource);
      return !!cfg?.apiKey?.trim();
    } catch {
      return false;
    }
  }

  /** Resolve config and check the API key. */
  protected async config(): Promise<C & { apiKey: string }> {
    let cfg: C;
    try {
      cfg = await resolveConfig(this.configSource);
    } catch (err) {
      throw new SmsError("not_configured", `Could not load ${this.name} config.`, { provider: this.name, cause: err });
    }
    const apiKey = cfg?.apiKey?.trim();
    if (!apiKey) {
      throw new SmsError("not_configured", `${this.name} API key is not configured.`, { provider: this.name });
    }
    return { ...cfg, apiKey };
  }

  protected request(req: HttpRequest, secrets: Array<string | undefined>): Promise<HttpResponse> {
    return httpRequest(this.name, req, this.options, secrets);
  }

  protected unsupported(operation: string): never {
    throw new SmsError("unsupported", `${this.name} does not support ${operation}.`, { provider: this.name });
  }
}

export function toRecipient(r: string | BulkRecipient): BulkRecipient {
  return typeof r === "string" ? { to: r } : r;
}
