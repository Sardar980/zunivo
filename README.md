# ZUNIVO — Global Social Communication Super App (v1.0.0)

> **One World. Every Connection.**  
> **DESIGNED & DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS**

ZUNIVO is a real, full-stack, multi-platform social communication and creator ecosystem uniting:

- **Private Messaging (E2EE)**: 1:1 & Group chats, WebCrypto ECDH-P256 + HKDF-SHA-256 + AES-256-GCM encryption, verifiable Safety Numbers, Voice notes, Media/PDF attachments, Realtime typing, reactions, replies, edit/delete-for-everyone (60m window), pin/star, disappearing timers, and PBKDF2-encrypted chat backups.
- **Voice & Video Calling**: LiveKit SFU WebRTC integration (`livekit-client` + `livekit-token` Edge Function), 1:1, Group Rooms, Audio Rooms, Scheduled Calls, Waiting Rooms, Screen Share, Gallery/Active Speaker view, Audio-only weak-network fallback, and Android Foreground Call Service.
- **Social Network & Explore**: Public/private profiles, Posts (text, multi-photo, video), hashtags, mentions, comments, reactions, bookmarks, follows, and discovery rail.
- **ZUNIVO Clips**: Vertical short-video studio with trim, aspect-ratio, filter presets, drafts, and verified CC0/Original licensed audio catalog.
- **24-Hour Stories & Status**: Photo/Video/Text stories, Close Friends privacy, Highlights, reactions, and replies.
- **Live Streaming**: Broadcast studio architecturally separated from interactive calls (WHIP/RTMP → HLS design) with live Realtime audience chat.
- **Communities & Channels**: Public/private communities, membership approval, Announcement/Topic/Voice channels, polls, and events.
- **Universal Social Share Studio**: Multi-platform composer, drafts, native Android/Web Share Sheet, and official OAuth/deep-link flows for TikTok, Instagram, Facebook, YouTube, WhatsApp, and Telegram.
- **Server-Side AI Assistant**: Authenticated Edge Function gateway (`GEMINI_API_KEY` / `OPENAI_API_KEY`) covering translation, captions, smart replies, summaries, hashtags, and accessibility alt-text — never fabricates output when unconfigured.
- **Creator Hub & Super Admin Control Center**: Live database telemetry, verification workflow, moderation queue, feature flags, audit logs, and Postgres RLS RBAC.
- **Native Android App (`com.mobeendigitalsolutions.zunivo`)**: Android 10–16 (API 29–36) Capacitor + custom Kotlin native plugins (`ZunivoNativePlugin`, `ZunivoCallService`, `ZunivoMessagingService`), signed Release APK & AAB.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database & RLS Security](docs/DATABASE.md)
- [Edge Functions & API Reference](docs/API.md)
- [Brand Guidelines](docs/BRAND_GUIDELINES.md)
- [Deployment & Environment Setup](docs/DEPLOYMENT.md)
- [Privacy Policy](docs/PRIVACY_POLICY.md)
- [Terms of Service](docs/TERMS_OF_SERVICE.md)
- [Release Notes v1.0.0](docs/RELEASE_NOTES.md)

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```
