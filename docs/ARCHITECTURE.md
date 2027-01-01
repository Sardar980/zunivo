# ZUNIVO v1.0.0 — System Architecture

**DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS**

## High-Level Topology

```
+-----------------------------------------------------------------------+
|  ZUNIVO Clients (Responsive Web / PWA on Vercel + Android API 29-36)  |
|  React 19 + TypeScript + Vite 6 + Adaptive CSS Engine + WebCrypto     |
|  Capacitor 7 + Custom Kotlin (ZunivoNativePlugin, ZunivoCallService)  |
+------------------------------+----------------------------------------+
                               | HTTPS / WSS (Publishable Key + User JWT)
                               v
+-----------------------------------------------------------------------+
|  Supabase Cloud (ap-south-1)                                          |
|  - PostgreSQL 17 (40+ normalized tables, strict RLS on every table)   |
|  - Supabase Auth (Email/Password, Recovery, OAuth + Phone OTP Fn)     |
|  - Supabase Realtime (Messaging, Typing Broadcast, Live Chat, Notifs) |
|  - Supabase Storage (7 buckets with user-folder scoped RLS)           |
|  - 6 Edge Functions:                                                  |
|      livekit-token | ai-assistant | auth-phone-otp |                  |
|      social-oauth-publish | account-data-ops | fcm-notify             |
+------------------------------+----------------------------------------+
                               | Server-Side Secrets Only
                               v
+-----------------------------------------------------------------------+
|  External Providers (Configured via Supabase Edge Function Secrets)   |
|  - LiveKit SFU + TURN (Voice/Video Rooms)                             |
|  - Twilio Verify (SMS OTP)                                            |
|  - Gemini / OpenAI (AI Assistant)                                     |
|  - Firebase Cloud Messaging v1 (Android Push)                         |
|  - Official Social OAuth APIs (TikTok, Meta, YouTube)                 |
+-----------------------------------------------------------------------+
```

## Security Principles
1. Zero secrets or service-role keys in frontend bundles or Git.
2. Row-Level Security (`RLS`) enabled on 100% of `public` tables, audited with Supabase Security Advisor (`0 lints`).
3. Private `SECURITY DEFINER` helpers isolated in non-exposed `private` schema with `set search_path = ''` and `REVOKE EXECUTE FROM PUBLIC`.
4. WebCrypto E2EE private keys never leave the client device.
5. Honest fail-closed behavior: missing external provider keys return HTTP `503` with explicit setup requirements — zero fabricated OTPs, AI results, or calls.
