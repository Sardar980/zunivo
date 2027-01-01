# ZUNIVO v1.0.0 — Database, API & Deployment Guide

## Database Schema (Supabase PostgreSQL 17)
Four normalized migrations applied to project `rhtdnscduxkvgqmshkje` (`ap-south-1`):
1. `001_core_identity_devices_security`: `profiles`, `linked_identities`, `user_devices`, `user_sessions`, `user_prekeys`, `user_blocks`, `subscriptions`, `platform_settings`, `feature_flags`, `audit_logs`, plus `private.is_admin()` / `private.is_super_admin()` helpers.
2. `002_messaging_e2ee_calls`: `conversations`, `conversation_participants`, `messages`, `message_reactions`, `message_receipts`, `starred_messages`, `chat_backups`, `calls`, `call_participants`.
3. `003_social_clips_stories_live_communities`: `follows`, `friend_requests`, `posts`, `post_comments`, `post_reactions`, `post_bookmarks`, `licensed_audio_tracks`, `clips`, `clip_interactions`, `clip_comments`, `close_friends`, `stories`, `story_views`, `live_streams`, `live_chat_messages`, `communities`, `community_members`, `community_channels`, `community_polls`, `community_poll_votes`, `community_events`.
4. `004_share_studio_notifications_moderation_storage`: `share_studio_drafts`, `connected_social_accounts`, `publish_history`, `notifications`, `notification_preferences`, `reports`, `moderation_actions`, `verification_requests`, auto-profile signup trigger, 7 RLS-scoped Storage buckets, and Realtime publication.

## Deployed Supabase Edge Functions
| Function | JWT Auth | Purpose | Required Server Secrets (for live external dispatch) |
|---|---|---|---|
| `auth-phone-otp` | Public (rate-limited) | E.164 SMS OTP via Twilio Verify | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` |
| `livekit-token` | Required | HS256 LiveKit SFU room tokens | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| `ai-assistant` | Required | 10-task server-side AI gateway | `GEMINI_API_KEY` or `OPENAI_API_KEY` |
| `social-oauth-publish` | Required | External social API capability & authorized share links | `TIKTOK_CLIENT_*`, `META_APP_*`, `GOOGLE_YOUTUBE_CLIENT_*` |
| `account-data-ops` | Required | GDPR JSON data export & permanent deletion | Built-in `SUPABASE_SERVICE_ROLE_KEY` |
| `fcm-notify` | Required | Firebase Cloud Messaging v1 push dispatcher | `FCM_SERVICE_ACCOUNT_JSON` |

## Configuring External Provider Secrets
```bash
supabase secrets set --project-ref rhtdnscduxkvgqmshkje \
  LIVEKIT_URL=wss://... LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=... \
  TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_VERIFY_SERVICE_SID=... \
  GEMINI_API_KEY=...
```
