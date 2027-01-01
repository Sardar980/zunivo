export const DEFAULT_TEXTBEE_BASE_URL = "https://api.textbee.dev/api/v1";
export const DEFAULT_TEXTBEE_TIMEOUT_MS = 12_000;
export const E164_REGEX = /^\+[1-9]\d{6,14}$/;
export const PK_MOBILE_E164_REGEX = /^\+923\d{9}$/;

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  error?: string;
}

/**
 * Normalizes Pakistan (+92) local/pasted mobile formats and validates international E.164 numbers.
 */
export function normalizePhoneToE164(rawPhone: string, countryCode?: string | null): NormalizedPhoneResult {
  let cleaned = String(rawPhone ?? "").trim().replace(/[\s\-().]/g, "");
  if (!cleaned) {
    return {
      valid: false,
      e164: "",
      error: "Provide a valid international phone number in E.164 format (e.g. +923001234567).",
    };
  }

  // Convert 00 international prefix to +
  if (cleaned.startsWith("00")) {
    cleaned = `+${cleaned.slice(2)}`;
  }

  const upperCountry = (countryCode ?? "").trim().toUpperCase();

  // Pakistan (+92) normalization:
  // Supports "+923001234567", "+9203001234567", "923001234567", "03001234567", and "3001234567" (when PK)
  if (cleaned.startsWith("+9203") && cleaned.length === 14) {
    cleaned = `+92${cleaned.slice(4)}`;
  } else if (/^9203\d{9}$/.test(cleaned)) {
    cleaned = `+92${cleaned.slice(3)}`;
  } else if (/^923\d{9}$/.test(cleaned)) {
    cleaned = `+${cleaned}`;
  } else if (/^03\d{9}$/.test(cleaned)) {
    cleaned = `+92${cleaned.slice(1)}`;
  } else if (upperCountry === "PK" && /^3\d{9}$/.test(cleaned)) {
    cleaned = `+92${cleaned}`;
  }

  if (!E164_REGEX.test(cleaned)) {
    return {
      valid: false,
      e164: cleaned,
      error: "Provide a valid international phone number in E.164 format (e.g. +923001234567).",
    };
  }

  if (cleaned.startsWith("+92") && !PK_MOBILE_E164_REGEX.test(cleaned)) {
    return {
      valid: false,
      e164: cleaned,
      error: "Pakistan mobile numbers must be in +923XXXXXXXXX format (10 digits starting with 3 after +92).",
    };
  }

  return { valid: true, e164: cleaned };
}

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
        | "SMS_GATEWAY_DEVICE_OFFLINE"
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

function isDeviceOrSimFailure(httpStatus: number, detailLower: string): boolean {
  if (httpStatus === 503) return true;
  const indicators = [
    "offline",
    "no active device",
    "device not found",
    "device is not",
    "disconnected",
    "fcm",
    "sim ",
    "sim card",
    "no sim",
    "carrier",
    "gateway unavailable",
  ];
  return indicators.some((kw) => detailLower.includes(kw));
}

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
    const safeDetail = redactSecrets(rawDetail, [apiKey, params.message, recipient]);
    const lowerDetail = rawDetail.toLowerCase();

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

    if (isDeviceOrSimFailure(res.status, lowerDetail)) {
      logger({
        level: "error",
        event: "sms_gateway_device_or_sim_failure",
        provider: "textbee",
        endpoint,
        recipient: maskedRecipient,
        httpStatus: res.status,
        durationMs,
        errorCode: "SMS_GATEWAY_DEVICE_OFFLINE",
      });
      return {
        ok: false,
        httpStatus: 503,
        endpoint,
        durationMs,
        errorCode: "SMS_GATEWAY_DEVICE_OFFLINE",
        message:
          "ZUNIVO SMS Gateway phone is offline or its SIM could not send SMS. Confirm the Android gateway device is online with active SIM signal and retry.",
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
