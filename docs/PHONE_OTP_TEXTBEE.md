# ZUNIVO v1.2.1 — Phone SMS OTP & TextBee Integration

**Brand:** ZUNIVO — *One World. Every Connection.*  
**Creator:** DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS  
**Supabase Project:** `rhtdnscduxkvgqmshkje`  
**Edge Function:** `auth-phone-otp` (v4.0.0)

---

## 1. Security Architecture (`private.phone_otp_challenges` + `service_role`-Only RPCs)

- Schema `private` is **never** exposed to PostgREST.
- Table `private.phone_otp_challenges` has Row Level Security (RLS) enabled with **0 public policies** (deny-by-default) and `REVOKE ALL` from `public`, `anon`, and `authenticated`.
- All OTP challenge operations execute exclusively through 6 hardened `SECURITY DEFINER` (`SET search_path = ''`, owner `postgres`) RPCs introduced in migrations `20270101120610_phone_otp_service_rpcs.sql` and `20270101121556_fix_phone_otp_rpc_builtins.sql`:
  - `public.phone_otp_check_send_limits` — DB-backed 60s resend cooldown, 5 sends/hour per phone, 15 sends/hour per hashed IP.
  - `public.phone_otp_create_challenge` — Advisory-locked per-phone atomic invalidation of prior active OTPs + salted HMAC-SHA256 challenge insertion + stale (>24h) cleanup.
  - `public.phone_otp_get_active_challenge` — Fetches unexpired, unconsumed challenge with strict `user_id` binding for authenticated `verify_phone`/`change_phone` flows.
  - `public.phone_otp_record_failed_attempt` — Atomic attempt counter increment with auto-invalidation at 5 attempts.
  - `public.phone_otp_consume_challenge` — Atomic single-use consumption preventing concurrent replay races.
  - `public.phone_otp_consume_by_phone` — Consumes active challenges for optional fallback providers.
- Every RPC revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`, grants `EXECUTE` strictly to `service_role`, and asserts `request.jwt.claim.role = 'service_role'` inside the function body as defense-in-depth.

## 2. Official TextBee REST API Configuration

- **Endpoint:** `POST https://api.textbee.dev/api/v1/gateway/send-sms` (or `/gateway/devices/{TEXTBEE_DEVICE_ID}/send-sms` if `TEXTBEE_DEVICE_ID` is optionally set).
- **Headers:** `Content-Type: application/json`, `x-api-key: <TEXTBEE_API_KEY>` (server-side Edge Function secret only).
- **Payload:** `{"recipients":["+923XXXXXXXXX"],"message":"Your ZUNIVO verification code is 123456. Valid for 5 minutes. Never share this code."}`
- **Required Supabase Secret:** Add `TEXTBEE_API_KEY` under **Supabase Dashboard → Project `rhtdnscduxkvgqmshkje` → Edge Functions → Secrets**. Never place `TEXTBEE_API_KEY` in frontend code, `.env`, GitHub, or logs.

## 3. Carrier & International SMS Routing Limitations

- ZUNIVO uses the free-first **TextBee Android SMS Gateway** backed by the operator's physical Android device (`ZUNIVO SMS Gateway`) and Pakistan mobile SIM card.
- **Pakistan (+923XXXXXXXXX) mobile numbers** are the primary supported routing path.
- **International SMS delivery is NOT guaranteed globally:** outbound international SMS depends on the Pakistan carrier SIM's international SMS balance, roaming/ILD enablement, and destination carrier filtering.
- **Gateway availability:** SMS delivery requires the Android gateway phone to stay powered on, connected to the internet, and registered on the cellular network with active SIM SMS credit/bundle. Offline or SIM errors are surfaced truthfully as `SMS_GATEWAY_DEVICE_OFFLINE` / `SMS_PROVIDER_TIMEOUT`.
- **Global fallback:** Email + Password (with verified Resend SMTP) and Google OAuth work globally with zero phone verification requirement.
