export const DEFAULT_TEXTBEE_BASE_URL = "https://api.textbee.dev/api/v1";
export const DEFAULT_TEXTBEE_TIMEOUT_MS = 12_000;
export const E164_REGEX = /^\+[1-9]\d{6,14}$/;

export interface SafeLogEntry {
  level: "info" | "warn" | "error";
  event: string;
  provider: "textbee";
  endpoint?: string;
  recipient?: string;
  httpStatus?: number;
  durationMs?: number;
  errorCode?: string;
}

export type SafeLogger = (entry: SafeLogEntry) => void;

export interface SendTextBeeSmsParams {
  apiKey: string;
  recipientE164: string;
  message: string;
  baseUrl?: string | null;
  deviceId?: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  logger?: SafeLogger;
}

export type SendTextBeeSmsResult =
  | {
      ok: true;
      httpStatus: number;
      endpoint: string;
      durationMs: number;
      providerMessageId: string | null;
    }
  | {
      ok: false;
      httpStatus: number;
      endpoint: string;
      durationMs: number;
      errorCode:
        | "SMS_PROVIDER_NOT_CONFIGURED"
        | "INVALID_PHONE"
        | "SMS_PROVIDER_TIMEOUT"
        | "SMS_GATEWAY_UNREACHABLE"
        | "SMS_PROVIDER_AUTH_FAILED"
        | "SMS_PROVIDER_RATE_LIMITED"
        | "SMS_GATEWAY_REJECTED";
      message: string;
    };

export function resolveTextBeeEndpoint(baseUrl?: string | null, deviceId?: string | null): string {
  const cleanBase = (baseUrl?.trim() || DEFAULT_TEXTBEE_BASE_URL).replace(/\/+$/, "");
  const cleanDevice = deviceId?.trim();
  if (cleanDevice) {
    return `${cleanBase}/gateway/devices/${encodeURIComponent(cleanDevice)}/send-sms`;
  }
  return `${cleanBase}/gateway/send-sms`;
}

export function buildTextBeeOtpMessage(otp: string): string {
  return `Your ZUNIVO verification code is ${otp}. Valid for 5 minutes. Never share this code.`;
}

export function maskPhoneForLog(e164: string): string {
  const cleaned = e164.replace(/\s+/g, "");
  if (cleaned.length < 7) return "***";
  return `${cleaned.slice(0, Math.min(6, cleaned.length - 3))}****${cleaned.slice(-3)}`;
}

export function redactSecrets(input: string, secrets: Array<string | null | undefined>): string {
  let out = input;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 4) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  return out;
}

const defaultLogger: SafeLogger = (entry) => {
  const serialized = JSON.stringify(entry);
  if (entry.level === "error") console.error(serialized);
  else if (entry.level === "warn") console.warn(serialized);
  else console.info(serialized);
};

export async function sendTextBeeSms(params: SendTextBeeSmsParams): Promise<SendTextBeeSmsResult> {
  const endpoint = resolveTextBeeEndpoint(params.baseUrl, params.deviceId);
  const logger = params.logger ?? defaultLogger;
  const fetchFn = params.fetchImpl ?? fetch;
  const apiKey = params.apiKey.trim();
  const recipient = params.recipientE164.trim();
  const timeoutMs = Math.min(30_000, Math.max(1_000, params.timeoutMs ?? DEFAULT_TEXTBEE_TIMEOUT_MS));
  const maskedRecipient = maskPhoneForLog(recipient);
  const startedAt = Date.now();

  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 503,
      endpoint,
      durationMs: 0,
      errorCode: "SMS_PROVIDER_NOT_CONFIGURED",
      message: "TextBee API key is not configured in server secrets.",
    };
  }

  if (!E164_REGEX.test(recipient)) {
    return {
      ok: false,
      httpStatus: 400,
      endpoint,
      durationMs: 0,
      errorCode: "INVALID_PHONE",
      message: "Recipient phone number must be in E.164 format (e.g. +923001234567).",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        recipients: [recipient],
        message: params.message,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const durationMs = Date.now() - startedAt;
    const isAbort =
      (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) ||
      controller.signal.aborted;

    const errorCode = isAbort ? "SMS_PROVIDER_TIMEOUT" : "SMS_GATEWAY_UNREACHABLE";
    logger({
      level: "error",
      event: "sms_send_network_error",
      provider: "textbee",
      endpoint,
      recipient: maskedRecipient,
      durationMs,
      errorCode,
    });

    return {
      ok: false,
      httpStatus: isAbort ? 504 : 502,
      endpoint,
      durationMs,
      errorCode,
      message: isAbort
        ? "TextBee SMS gateway timed out. Confirm your ZUNIVO SMS Gateway phone is online and try again."
        : "Could not reach TextBee SMS gateway. Please retry shortly.",
    };
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Date.now() - startedAt;
  const rawBody = await res.text().catch(() => "");
  let parsedBody: Record<string, unknown> | null = null;
  if (rawBody) {
    try {
      const candidate = JSON.parse(rawBody);
      if (candidate && typeof candidate === "object") {
        parsedBody = candidate as Record<string, unknown>;
      }
    } catch {
      // Non-JSON response body
    }
  }

  if (!res.ok) {
    const rawDetail = String(parsedBody?.message || parsedBody?.error || rawBody || "").slice(0, 180);
    const safeDetail = redactSecrets(rawDetail, [apiKey, params.message]);

    if (res.status === 401 || res.status === 403) {
      logger({
        level: "error",
        event: "sms_send_auth_failed",
        provider: "textbee",
        endpoint,
        recipient: maskedRecipient,
        httpStatus: res.status,
        durationMs,
        errorCode: "SMS_PROVIDER_AUTH_FAILED",
      });
      return {
        ok: false,
        httpStatus: 502,
        endpoint,
        durationMs,
        errorCode: "SMS_PROVIDER_AUTH_FAILED",
        message: "TextBee API authentication failed. Verify server SMS gateway configuration.",
      };
    }

    if (res.status === 429) {
      logger({
        level: "warn",
        event: "sms_send_rate_limited",
        provider: "textbee",
        endpoint,
        recipient: maskedRecipient,
        httpStatus: res.status,
        durationMs,
        errorCode: "SMS_PROVIDER_RATE_LIMITED",
      });
      return {
        ok: false,
        httpStatus: 429,
        endpoint,
        durationMs,
        errorCode: "SMS_PROVIDER_RATE_LIMITED",
        message: "TextBee SMS daily or rate limit reached. Please try again later.",
      };
    }

    logger({
      level: "error",
      event: "sms_send_rejected",
      provider: "textbee",
      endpoint,
      recipient: maskedRecipient,
      httpStatus: res.status,
      durationMs,
      errorCode: "SMS_GATEWAY_REJECTED",
    });

    return {
      ok: false,
      httpStatus: 502,
      endpoint,
      durationMs,
      errorCode: "SMS_GATEWAY_REJECTED",
      message: `TextBee gateway returned HTTP ${res.status}${safeDetail ? `: ${safeDetail}` : ""}`,
    };
  }

  const dataField =
    parsedBody?.data && typeof parsedBody.data === "object"
      ? (parsedBody.data as Record<string, unknown>)
      : null;
  const providerMessageId =
    typeof dataField?.smsBatchId === "string"
      ? dataField.smsBatchId
      : typeof dataField?._id === "string"
        ? dataField._id
        : typeof parsedBody?.id === "string"
          ? parsedBody.id
          : null;

  logger({
    level: "info",
    event: "sms_send_accepted",
    provider: "textbee",
    endpoint,
    recipient: maskedRecipient,
    httpStatus: res.status,
    durationMs,
  });

  return {
    ok: true,
    httpStatus: res.status,
    endpoint,
    durationMs,
    providerMessageId,
  };
}
