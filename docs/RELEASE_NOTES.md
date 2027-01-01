# ZUNIVO v1.1.0 — Production Readiness & Free-First Upgrade Release Notes

**Release Date:** January 1, 2027  
**Version:** `1.1.0` (Android `versionCode: 2`, Package `com.mobeendigitalsolutions.zunivo`)  
**Creator:** DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS

## Highlights in v1.1.0
1. **Security & Database Hardening (Migrations `006`–`009`):**
   - Added `messages_guard_update` trigger preventing non-senders from editing/deleting another user's messages while enforcing a server-side 60-minute Delete-for-Everyone limit and allowing safe FK `ON DELETE SET NULL` GDPR cascades.
   - Eliminated self-referential `profiles` RLS recursion and added `SECURITY INVOKER` `profiles_guard_privileged` trigger blocking unauthorized role/verification/tier self-escalation.
   - Added atomic Postgres triggers for cross-user Post likes/comments, Clip likes/saves, Community member counts, and Conversation unread badges.
   - Scoped `chat-media` Storage read access to verified conversation participants (`private.is_chat_media_participant`).
   - Upgraded `account-data-ops` v2 to purge all user-owned storage files across 7 buckets before permanent GDPR account deletion.
2. **Free-First Real-Time Voice & Video Calling:**
   - Added **Free 1:1 WebRTC P2P calling** over Supabase Realtime signaling + public Google STUN (`$0` on standard NATs) with local + remote streams, ICE status, reconnection, and real-time in-call chat.
   - Included ready-to-deploy **Self-Hosted LiveKit SFU + Coturn TURN** Docker Compose stack (`infra/livekit-selfhosted/`) as a `$0` SaaS alternative for multi-party rooms.
3. **Free-First AI Architecture (`ai-assistant` v2):**
   - Strict `autoPaidSwitch: false` policy prioritizing Self-Hosted Ollama, Google Gemini AI Studio Free, Groq Free, and OpenRouter `:free` models (zero credit card required), plus free on-device deterministic tools and browser Web Speech API voice-to-text.
4. **Auth, Messaging & Android v1.1.0 Polish:**
   - Live message read receipts (`message_receipts`), active `user_sessions` recording, individual device revocation, linked identity viewer, in-app password update, React.lazy route code-splitting, and Android `adjustResize` + `hardwareAccelerated` optimization.
5. **Verified Real-World Testing:**
   - **20/20** live two-user integration, E2EE, Storage, atomic social, RLS attack, and GDPR export/deletion checks **PASSED** against Supabase.
   - **6/6** Vitest cryptography/validation tests **PASSED**.
   - **53/53** Playwright 11-viewport responsive checks **PASSED**.
