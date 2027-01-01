import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  buildTextBeeOtpMessage,
  DEFAULT_TEXTBEE_TIMEOUT_MS,
  maskPhoneForLog,
  normalizePhoneToE164,
  redactSecrets,
  resolveTextBeeEndpoint,
  sendTextBeeSms,
} from "./textbee.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const OTP_EXPIRY_SEC = 5 * 60; // 5 minutes
const RESEND_COOLDOWN_SEC = 60; // 60 seconds
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_SENDS_PER_PHONE_HOUR = 5;
const MAX_SENDS_PER_IP_HOUR = 15;

const ROUTING_LIMITATION_NOTE =
  "SMS delivery runs via the ZUNIVO TextBee Android SMS Gateway (Pakistan carrier SIM). Pakistan (+92) mobile numbers are primary; international SMS delivery depends on carrier routing and roaming support and is not guaranteed globally. Email + Password and Google Sign-In remain available worldwide.";

type OtpPurpose = "auth" | "verify_phone" | "change_phone";
type GatewayMode = "auto" | "textbee" | "capcom6" | "traccar" | "generic";

interface LimitCheckResult {
  allowed?: boolean;
  error?: string;
  retry_after_sec?: number;
}

interface ActiveChallengeResult {
  found?: boolean;
  error?: string;
  id?: string;
  code_hash?: string;
  attempts?: number;
  max_attempts?: number;
  purpose?: string;
  user_id?: string | null;
  provider?: string;
  attempts_remaining?: number;
}

interface FailedAttemptResult {
  ok?: boolean;
  attempts_remaining?: number;
  invalidated?: boolean;
}

interface ConsumeChallengeResult {
  consumed?: boolean;
  error?: string;
  id?: string;
  purpose?: string;
  provider?: string;
}

function jsonResponse(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function logAuthOtpEvent(
  level: "info" | "warn" | "error",
  payload: Record<string, unknown>,
): void {
  const serialized = JSON.stringify({ scope: "auth-phone-otp", ...payload });
  if (level === "error") console.error(serialized);
  else if (level === "warn") console.warn(serialized);
  else console.info(serialized);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Cryptographically uniform 6-digit OTP generator using rejection sampling (no modulo bias).
 */
function generateSixDigitOtp(): string {
  const range = 900_000;
  const limit = Math.floor(0x1_0000_0000 / range) * range;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return String(100_000 + (buf[0] % range));
    }
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

async function computeSaltedOtpHmac(secretKey: string, saltHex: string, phone: string, otp: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${saltHex}:${phone}:${otp}`),
  );
  return bytesToHex(new Uint8Array(sig));
}

async function createStoredOtpHash(secretKey: string, phone: string, otp: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = bytesToHex(saltBytes);
  const hmacHex = await computeSaltedOtpHmac(secretKey, saltHex, phone, otp);
  return `${saltHex}:${hmacHex}`;
}

async function verifyStoredOtpHash(secretKey: string, phone: string, otp: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [saltHex, expectedHex] = parts;
  const actualHex = await computeSaltedOtpHmac(secretKey, saltHex, phone, otp);
  const actualBytes = hexToBytes(actualHex);
  const expectedBytes = hexToBytes(expectedHex);
  if (!actualBytes || !expectedBytes) return false;
  return timingSafeEqual(actualBytes, expectedBytes);
}

function resolveGatewayMode(url: string, configuredMode?: string | null): Exclude<GatewayMode, "auto"> {
  const m = (configuredMode ?? "auto").toLowerCase();
  if (m === "textbee" || m === "capcom6" || m === "traccar" || m === "generic") return m;
  const lowerUrl = url.toLowerCase();
  if (lowerUrl.includes("textbee.dev")) return "textbee";
  if (lowerUrl.includes("sms-gate.app") || lowerUrl.includes("/3rdparty/v1/message")) return "capcom6";
  if (lowerUrl.includes(":8082")) return "traccar";
  return "generic";
}

function buildGatewayRequest(
  token: string,
  basicUser: string | undefined,
  mode: Exclude<GatewayMode, "auto">,
  phone: string,
  message: string,
): { headers: Record<string, string>; body: Record<string, unknown> } {
  if (mode === "textbee") {
    return {
      headers: {
        "Content-Type": "application/json",
        "x-api-key": token,
      },
      body: { recipients: [phone], message },
    };
  }
  if (mode === "capcom6") {
    const authHeader = basicUser
      ? `Basic ${btoa(`${basicUser}:${token}`)}`
      : `Bearer ${token}`;
    return {
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader,
      },
      body: { phoneNumbers: [phone], message },
    };
  }
  if (mode === "traccar") {
    return {
      headers: {
        "Content-Type": "application/json",
        Authorization: token,
      },
      body: { to: phone, message },
    };
  }
  return {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-api-key": token,
    },
    body: { to: phone, recipients: [phone], phoneNumbers: [phone], message },
  };
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405);

  const textbeeApiKey = Deno.env.get("TEXTBEE_API_KEY")?.trim();
  const textbeeBaseUrl = Deno.env.get("TEXTBEE_BASE_URL")?.trim();
  const textbeeDeviceId = Deno.env.get("TEXTBEE_DEVICE_ID")?.trim();
  const textbeeTimeoutRaw = Number(Deno.env.get("TEXTBEE_TIMEOUT_MS") ?? DEFAULT_TEXTBEE_TIMEOUT_MS);
  const textbeeTimeoutMs = Number.isFinite(textbeeTimeoutRaw) ? textbeeTimeoutRaw : DEFAULT_TEXTBEE_TIMEOUT_MS;

  const selfHostedSmsUrl = Deno.env.get("SELF_HOSTED_SMS_GATEWAY_URL")?.trim();
  const selfHostedSmsToken = Deno.env.get("SELF_HOSTED_SMS_GATEWAY_TOKEN")?.trim();
  const selfHostedSmsBasicUser = Deno.env.get("SELF_HOSTED_SMS_GATEWAY_BASIC_USER")?.trim();
  const selfHostedSmsMode = Deno.env.get("SELF_HOSTED_SMS_GATEWAY_MODE")?.trim();

  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID")?.trim();
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN")?.trim();
  const verifySid = Deno.env.get("TWILIO_VERIFY_SERVICE_SID")?.trim();
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  const hasTextBee = Boolean(textbeeApiKey);
  const hasSelfHosted = Boolean(selfHostedSmsUrl && selfHostedSmsToken);
  const hasTwilio = Boolean(accountSid && authToken && verifySid);

  const activeProvider = hasTextBee
    ? "textbee"
    : hasSelfHosted
      ? "self_hosted_android_sms"
      : hasTwilio
        ? "twilio_verify"
        : null;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "send").trim().toLowerCase();
    const rawPurpose = String(body.purpose ?? "auth").trim().toLowerCase();
    const purpose: OtpPurpose =
      rawPurpose === "verify_phone" || rawPurpose === "change_phone" ? rawPurpose : "auth";

    if (action === "status") {
      return jsonResponse({
        configured: Boolean(activeProvider),
        activeProvider,
        version: "4.0.0",
        routingNote: ROUTING_LIMITATION_NOTE,
        policy: {
          expirySec: OTP_EXPIRY_SEC,
          cooldownSec: RESEND_COOLDOWN_SEC,
          maxAttempts: MAX_VERIFY_ATTEMPTS,
          maxSendsPerPhoneHour: MAX_SENDS_PER_PHONE_HOUR,
          maxSendsPerIpHour: MAX_SENDS_PER_IP_HOUR,
        },
        providers: [
          {
            id: "textbee",
            name: "TextBee Android SMS Gateway (Official REST API)",
            configured: hasTextBee,
            endpoint: resolveTextBeeEndpoint(textbeeBaseUrl, textbeeDeviceId),
            freeOption: true,
            creditCardRequired: false,
          },
          {
            id: "self_hosted_android_sms",
            name: "Self-Hosted Android SMS Gateway (CapCom6 / Traccar / Custom)",
            configured: hasSelfHosted,
            mode: hasSelfHosted ? resolveGatewayMode(selfHostedSmsUrl!, selfHostedSmsMode) : null,
            freeOption: true,
            creditCardRequired: false,
          },
          {
            id: "twilio_verify",
            name: "Twilio Verify SMS",
            configured: hasTwilio,
            freeOption: false,
            creditCardRequired: true,
          },
        ],
      });
    }

    const phoneNorm = normalizePhoneToE164(
      String(body.phone ?? ""),
      typeof body.countryCode === "string" ? body.countryCode : null,
    );
    const code = String(body.code ?? "").trim();

    if (!phoneNorm.valid) {
      return jsonResponse(
        {
          error: "INVALID_PHONE",
          message: phoneNorm.error ?? "Provide a valid international phone number in E.164 format (e.g. +923001234567).",
        },
        400,
      );
    }

    const phone = phoneNorm.e164;
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const otpSecret = Deno.env.get("PHONE_OTP_HMAC_SECRET") || serviceRole;

    if (!supabaseUrl || !serviceRole) {
      return jsonResponse({ error: "SERVER_MISCONFIGURED", message: "Backend environment is incomplete." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceRole);

    // Resolve authenticated user if Authorization header was passed
    let authUser: { id: string; email?: string | null } | null = null;
    const authHeader = req.headers.get("Authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data } = await userClient.auth.getUser();
      if (data?.user) {
        authUser = { id: data.user.id, email: data.user.email };
      }
    }

    // Authenticated-only purposes MUST have a valid session JWT
    if ((purpose === "verify_phone" || purpose === "change_phone") && !authUser) {
      return jsonResponse(
        { error: "AUTH_REQUIRED", message: "Sign in to verify or change your account phone number." },
        401,
      );
    }

    if (!activeProvider) {
      return jsonResponse(
        {
          error: "SMS_PROVIDER_NOT_CONFIGURED",
          configured: false,
          message:
            "No SMS/OTP provider is configured yet. ZUNIVO never fabricates OTP codes or bypasses verification.",
          requiredSecrets: [
            "TEXTBEE_API_KEY (Free TextBee Android SMS Gateway: POST https://api.textbee.dev/api/v1/gateway/send-sms)",
            "OR SELF_HOSTED_SMS_GATEWAY_URL + SELF_HOSTED_SMS_GATEWAY_TOKEN (CapCom6 / Traccar)",
            "OR TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_VERIFY_SERVICE_SID (Paid)",
          ],
        },
        503,
      );
    }

    const maskedPhone = maskPhoneForLog(phone);
    const clientIpHash = await sha256Hex(`${getClientIp(req)}:${otpSecret.slice(0, 16)}`);

    // Helper: update authenticated user's profile + linked_identities + auth.users phone safely
    const linkPhoneToUser = async (userId: string): Promise<{ ok: boolean; conflict?: boolean; error?: string }> => {
      const { data: owner } = await admin
        .from("profiles")
        .select("id")
        .eq("phone_e164", phone)
        .neq("id", userId)
        .maybeSingle();

      if (owner) {
        return {
          ok: false,
          conflict: true,
          error: "This phone number is already linked to another ZUNIVO account.",
        };
      }

      const { error: profErr } = await admin
        .from("profiles")
        .update({
          phone_e164: phone,
          phone_verified: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);

      if (profErr) {
        if (profErr.code === "23505") {
          return {
            ok: false,
            conflict: true,
            error: "This phone number is already linked to another ZUNIVO account.",
          };
        }
        return { ok: false, error: "Could not update verified phone number on profile." };
      }

      await admin
        .from("linked_identities")
        .delete()
        .eq("user_id", userId)
        .eq("provider", "phone")
        .neq("provider_uid", phone);

      await admin.from("linked_identities").upsert(
        {
          user_id: userId,
          provider: "phone",
          provider_uid: phone,
          identifier: phone,
          verified: true,
        },
        { onConflict: "provider,provider_uid" },
      );

      try {
        await admin.auth.admin.updateUserById(userId, { phone, phone_confirm: true });
      } catch {
        // Non-fatal: profiles.phone_e164 + profiles.phone_verified + linked_identities are authoritative
      }

      return { ok: true };
    };

    // Helper: complete unauthenticated Phone OTP login/signup cleanly after verified SMS OTP
    const completePhoneAuthSession = async (): Promise<Record<string, unknown>> => {
      const { data: existingProfile } = await admin
        .from("profiles")
        .select("id, username, display_name, email, email_verified")
        .eq("phone_e164", phone)
        .eq("phone_verified", true)
        .maybeSingle();

      if (existingProfile?.id) {
        if (existingProfile.email && existingProfile.email_verified) {
          const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
            type: "magiclink",
            email: existingProfile.email,
          });
          const tokenHash = linkData?.properties?.hashed_token;
          if (!linkErr && tokenHash) {
            return {
              authMode: "existing_account_signin",
              tokenHash,
              tokenType: "magiclink",
              sessionReady: true,
              message: "Phone verified! Signing you in to your ZUNIVO account...",
            };
          }
        }
        return {
          authMode: "existing_account_verified",
          sessionReady: false,
          message:
            "Phone number verified. Sign in with your linked Email or Google account to access your session.",
        };
      }

      return {
        authMode: "new_phone_verified",
        sessionReady: false,
        requiresAccountLink: true,
        message:
          "Phone number verified via SMS! Complete your ZUNIVO registration with Email + Password or Google, then your phone will be linked in Profile Settings.",
      };
    };

    // ==========================
    // ACTION: SEND OTP
    // ==========================
    if (action === "send") {
      // Authenticated add/change check: catch conflict BEFORE spending an SMS
      if (authUser && (purpose === "verify_phone" || purpose === "change_phone")) {
        const { data: existingOwner } = await admin
          .from("profiles")
          .select("id")
          .eq("phone_e164", phone)
          .neq("id", authUser.id)
          .maybeSingle();
        if (existingOwner) {
          return jsonResponse(
            {
              error: "PHONE_ALREADY_LINKED",
              message: "This phone number is already linked to another ZUNIVO account.",
            },
            409,
          );
        }
      }

      // DB-backed cooldown & hourly rate-limit check via service_role-only RPC (private schema stays private)
      const { data: limitData, error: limitErr } = await admin.rpc("phone_otp_check_send_limits", {
        p_phone_e164: phone,
        p_ip_hash: clientIpHash,
        p_cooldown_sec: RESEND_COOLDOWN_SEC,
        p_max_per_phone_hour: MAX_SENDS_PER_PHONE_HOUR,
        p_max_per_ip_hour: MAX_SENDS_PER_IP_HOUR,
      });

      if (limitErr) {
        logAuthOtpEvent("error", { event: "otp_limit_rpc_failed", phone: maskedPhone, code: limitErr.code });
        return jsonResponse(
          { error: "CHALLENGE_STORAGE_FAILED", message: "Could not verify SMS rate-limit state." },
          500,
        );
      }

      const limitRes = (limitData ?? {}) as LimitCheckResult;
      if (limitRes.allowed === false) {
        const retryAfterSec = Math.max(1, Number(limitRes.retry_after_sec ?? RESEND_COOLDOWN_SEC));
        const isCooldown = limitRes.error === "COOLDOWN_ACTIVE";
        logAuthOtpEvent("warn", {
          event: isCooldown ? "otp_send_cooldown" : "otp_send_rate_limited",
          phone: maskedPhone,
          purpose,
          retryAfterSec,
        });
        return jsonResponse(
          {
            error: isCooldown ? "COOLDOWN_ACTIVE" : "RATE_LIMITED",
            retryAfterSec,
            message: isCooldown
              ? `Please wait ${retryAfterSec}s before requesting another SMS code.`
              : "Too many SMS verification requests. Please wait before trying again.",
          },
          429,
        );
      }

      // Provider 1 (Primary Free-First): Official TextBee REST API
      if (hasTextBee) {
        const otp = generateSixDigitOtp();
        const codeHash = await createStoredOtpHash(otpSecret, phone, otp);
        const smsText = buildTextBeeOtpMessage(otp);

        const smsRes = await sendTextBeeSms({
          apiKey: textbeeApiKey!,
          recipientE164: phone,
          message: smsText,
          baseUrl: textbeeBaseUrl,
          deviceId: textbeeDeviceId,
          timeoutMs: textbeeTimeoutMs,
        });

        if (!smsRes.ok) {
          return jsonResponse(
            {
              error: smsRes.errorCode,
              message: smsRes.message,
            },
            smsRes.httpStatus,
          );
        }

        const { error: createErr } = await admin.rpc("phone_otp_create_challenge", {
          p_phone_e164: phone,
          p_code_hash: codeHash,
          p_provider: "textbee",
          p_purpose: purpose,
          p_user_id: authUser?.id ?? null,
          p_ip_hash: clientIpHash,
          p_max_attempts: MAX_VERIFY_ATTEMPTS,
          p_expiry_sec: OTP_EXPIRY_SEC,
        });

        if (createErr) {
          logAuthOtpEvent("error", {
            event: "otp_challenge_insert_failed",
            provider: "textbee",
            phone: maskedPhone,
            code: createErr.code,
          });
          return jsonResponse(
            { error: "CHALLENGE_STORAGE_FAILED", message: "Failed to persist verification challenge." },
            500,
          );
        }

        logAuthOtpEvent("info", { event: "otp_sent", provider: "textbee", phone: maskedPhone, purpose });
        return jsonResponse({
          configured: true,
          provider: "textbee",
          status: "pending",
          cooldownSec: RESEND_COOLDOWN_SEC,
          expiresInSec: OTP_EXPIRY_SEC,
          maxAttempts: MAX_VERIFY_ATTEMPTS,
        });
      }

      // Provider 2 (Free-First Fallback): Other Self-Hosted Android SMS Gateways (CapCom6 / Traccar / Generic)
      if (hasSelfHosted) {
        const otp = generateSixDigitOtp();
        const codeHash = await createStoredOtpHash(otpSecret, phone, otp);
        const mode = resolveGatewayMode(selfHostedSmsUrl!, selfHostedSmsMode);
        const smsText = buildTextBeeOtpMessage(otp);
        const gwReq = buildGatewayRequest(
          selfHostedSmsToken!,
          selfHostedSmsBasicUser,
          mode,
          phone,
          smsText,
        );

        let gwRes: Response;
        try {
          gwRes = await fetch(selfHostedSmsUrl!, {
            method: "POST",
            headers: gwReq.headers,
            body: JSON.stringify(gwReq.body),
            signal: AbortSignal.timeout(DEFAULT_TEXTBEE_TIMEOUT_MS),
          });
        } catch (fetchErr) {
          const isTimeout = fetchErr instanceof Error && (fetchErr.name === "AbortError" || fetchErr.name === "TimeoutError");
          logAuthOtpEvent("error", {
            event: "sms_send_network_error",
            provider: `self_hosted_android_sms:${mode}`,
            phone: maskedPhone,
            timeout: isTimeout,
          });
          return jsonResponse(
            {
              error: isTimeout ? "SMS_PROVIDER_TIMEOUT" : "SMS_GATEWAY_UNREACHABLE",
              message: isTimeout
                ? "Android SMS Gateway timed out. Confirm your gateway phone is online."
                : "Could not reach Android SMS Gateway.",
            },
            isTimeout ? 504 : 502,
          );
        }

        if (!gwRes.ok) {
          const detail = redactSecrets((await gwRes.text().catch(() => "")).slice(0, 180), [
            selfHostedSmsToken,
            otp,
            phone,
          ]);
          return jsonResponse(
            {
              error: "SMS_GATEWAY_REJECTED",
              message: `SMS gateway returned HTTP ${gwRes.status}${detail ? `: ${detail}` : ""}`,
            },
            502,
          );
        }

        const { error: createErr } = await admin.rpc("phone_otp_create_challenge", {
          p_phone_e164: phone,
          p_code_hash: codeHash,
          p_provider: `self_hosted_android_sms:${mode}`,
          p_purpose: purpose,
          p_user_id: authUser?.id ?? null,
          p_ip_hash: clientIpHash,
          p_max_attempts: MAX_VERIFY_ATTEMPTS,
          p_expiry_sec: OTP_EXPIRY_SEC,
        });

        if (createErr) {
          logAuthOtpEvent("error", {
            event: "otp_challenge_insert_failed",
            provider: `self_hosted_android_sms:${mode}`,
            phone: maskedPhone,
            code: createErr.code,
          });
          return jsonResponse(
            { error: "CHALLENGE_STORAGE_FAILED", message: "Failed to persist verification challenge." },
            500,
          );
        }

        logAuthOtpEvent("info", { event: "otp_sent", provider: `self_hosted_android_sms:${mode}`, phone: maskedPhone, purpose });
        return jsonResponse({
          configured: true,
          provider: "self_hosted_android_sms",
          gatewayMode: mode,
          status: "pending",
          cooldownSec: RESEND_COOLDOWN_SEC,
          expiresInSec: OTP_EXPIRY_SEC,
          maxAttempts: MAX_VERIFY_ATTEMPTS,
        });
      }

      // Provider 3 (Optional Paid Fallback): Twilio Verify
      const basicAuth = btoa(`${accountSid}:${authToken}`);
      const form = new URLSearchParams({ To: phone, Channel: "sms" });
      const res = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/Verifications`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(DEFAULT_TEXTBEE_TIMEOUT_MS),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return jsonResponse(
          { error: "SMS_DELIVERY_FAILED", message: data?.message ?? "Twilio rejected the SMS request." },
          502,
        );
      }

      await admin.rpc("phone_otp_create_challenge", {
        p_phone_e164: phone,
        p_code_hash: `twilio:${String(data.sid ?? crypto.randomUUID())}`,
        p_provider: "twilio_verify",
        p_purpose: purpose,
        p_user_id: authUser?.id ?? null,
        p_ip_hash: clientIpHash,
        p_max_attempts: MAX_VERIFY_ATTEMPTS,
        p_expiry_sec: OTP_EXPIRY_SEC,
      });

      logAuthOtpEvent("info", { event: "otp_sent", provider: "twilio_verify", phone: maskedPhone, purpose });
      return jsonResponse({
        configured: true,
        provider: "twilio_verify",
        status: data.status ?? "pending",
        cooldownSec: RESEND_COOLDOWN_SEC,
        expiresInSec: OTP_EXPIRY_SEC,
        maxAttempts: MAX_VERIFY_ATTEMPTS,
      });
    }

    // ==========================
    // ACTION: VERIFY OTP
    // ==========================
    if (action === "verify") {
      if (!/^\d{6}$/.test(code)) {
        return jsonResponse(
          { verified: false, error: "INVALID_CODE", message: "Verification code must be exactly 6 digits." },
          400,
        );
      }

      // Managed DB OTP Challenge verification (TextBee & Self-Hosted Android SMS Gateways)
      if (hasTextBee || hasSelfHosted) {
        const { data: activeData, error: activeErr } = await admin.rpc("phone_otp_get_active_challenge", {
          p_phone_e164: phone,
          p_user_id: authUser?.id ?? null,
        });

        if (activeErr) {
          logAuthOtpEvent("error", { event: "otp_lookup_rpc_failed", phone: maskedPhone, code: activeErr.code });
          return jsonResponse(
            { verified: false, error: "CHALLENGE_LOOKUP_FAILED", message: "Could not validate verification challenge." },
            500,
          );
        }

        const latest = (activeData ?? {}) as ActiveChallengeResult;
        if (!latest.found || !latest.id || !latest.code_hash) {
          if (latest.error === "CHALLENGE_MISMATCH") {
            return jsonResponse(
              { verified: false, error: "CHALLENGE_MISMATCH", message: "Verification challenge does not match this account." },
              403,
            );
          }
          if (latest.error === "OTP_MAX_ATTEMPTS") {
            return jsonResponse(
              {
                verified: false,
                error: "OTP_MAX_ATTEMPTS",
                attemptsRemaining: 0,
                message: "Maximum 5 verification attempts exceeded. Request a new code.",
              },
              401,
            );
          }
          logAuthOtpEvent("warn", { event: "otp_verify_expired_or_missing", phone: maskedPhone, purpose });
          return jsonResponse(
            {
              verified: false,
              error: "OTP_EXPIRED_OR_NOT_FOUND",
              message: "Verification code expired or already used. Request a new code.",
            },
            401,
          );
        }

        const isMatch = await verifyStoredOtpHash(otpSecret, phone, code, latest.code_hash);
        if (!isMatch) {
          const { data: failData } = await admin.rpc("phone_otp_record_failed_attempt", {
            p_challenge_id: latest.id,
          });
          const failRes = (failData ?? {}) as FailedAttemptResult;
          const remaining = Math.max(0, Number(failRes.attempts_remaining ?? 0));

          logAuthOtpEvent("warn", {
            event: "otp_verify_wrong_code",
            phone: maskedPhone,
            attemptsRemaining: remaining,
          });
          return jsonResponse(
            {
              verified: false,
              error: remaining === 0 ? "OTP_MAX_ATTEMPTS" : "WRONG_CODE",
              attemptsRemaining: remaining,
              message:
                remaining === 0
                  ? "Maximum 5 verification attempts reached. Request a new code."
                  : `Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
            },
            401,
          );
        }

        // Atomic single-use consumption via service_role RPC (prevents concurrent replay race condition)
        const { data: consumeData, error: consumeErr } = await admin.rpc("phone_otp_consume_challenge", {
          p_challenge_id: latest.id,
          p_phone_e164: phone,
          p_user_id: authUser?.id ?? null,
        });
        const consumeRes = (consumeData ?? {}) as ConsumeChallengeResult;

        if (consumeErr || !consumeRes.consumed) {
          return jsonResponse(
            { verified: false, error: "OTP_ALREADY_USED", message: "This verification code has already been used." },
            401,
          );
        }

        const resolvedProvider = latest.provider === "textbee" || hasTextBee ? "textbee" : "self_hosted_android_sms";
        logAuthOtpEvent("info", { event: "otp_verified", provider: resolvedProvider, phone: maskedPhone, purpose });

        if (authUser) {
          const linkRes = await linkPhoneToUser(authUser.id);
          if (!linkRes.ok) {
            return jsonResponse(
              {
                verified: true,
                profileUpdated: false,
                error: linkRes.conflict ? "PHONE_ALREADY_LINKED" : "PROFILE_UPDATE_FAILED",
                message: linkRes.error ?? "Failed to update verified phone number.",
              },
              linkRes.conflict ? 409 : 500,
            );
          }
          return jsonResponse({
            verified: true,
            provider: resolvedProvider,
            profileUpdated: true,
            phone,
            message: "Phone number verified and saved to your ZUNIVO account.",
          });
        }

        const authOutcome = await completePhoneAuthSession();
        return jsonResponse({
          verified: true,
          provider: resolvedProvider,
          phone,
          ...authOutcome,
        });
      }

      // Twilio Verify check (dormant unless Twilio secrets are configured)
      const basicAuth = btoa(`${accountSid}:${authToken}`);
      const form = new URLSearchParams({ To: phone, Code: code });
      const res = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/VerificationCheck`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(DEFAULT_TEXTBEE_TIMEOUT_MS),
      });
      const data = await res.json().catch(() => ({}));
      const approved = res.ok && data.status === "approved";

      if (!approved) {
        return jsonResponse(
          { verified: false, error: "WRONG_CODE", status: data.status ?? "rejected", message: "Invalid or expired SMS code." },
          401,
        );
      }

      await admin.rpc("phone_otp_consume_by_phone", { p_phone_e164: phone });

      if (authUser) {
        const linkRes = await linkPhoneToUser(authUser.id);
        if (!linkRes.ok) {
          return jsonResponse(
            {
              verified: true,
              profileUpdated: false,
              error: linkRes.conflict ? "PHONE_ALREADY_LINKED" : "PROFILE_UPDATE_FAILED",
              message: linkRes.error ?? "Failed to update verified phone number.",
            },
            linkRes.conflict ? 409 : 500,
          );
        }
        return jsonResponse({
          verified: true,
          provider: "twilio_verify",
          profileUpdated: true,
          phone,
          message: "Phone number verified and saved to your ZUNIVO account.",
        });
      }

      const authOutcome = await completePhoneAuthSession();
      return jsonResponse({
        verified: true,
        provider: "twilio_verify",
        phone,
        ...authOutcome,
      });
    }

    return jsonResponse({ error: "INVALID_ACTION", message: "Unsupported action. Use status, send, or verify." }, 400);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Unexpected server error.";
    const safeMsg = redactSecrets(rawMsg, [textbeeApiKey, selfHostedSmsToken, authToken, serviceRole]);
    logAuthOtpEvent("error", { event: "unhandled_exception", message: safeMsg.slice(0, 180) });
    return jsonResponse({ error: "INTERNAL_ERROR", message: "Unexpected error processing phone verification." }, 500);
  }
});
