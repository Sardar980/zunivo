export type UserRole = 'user' | 'creator' | 'moderator' | 'super_admin';
export type SubscriptionTier = 'free' | 'plus' | 'creator' | 'business' | 'enterprise';

export interface PublicProfile {
  id: string;
  zunivo_uid: string;
  username: string;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  cover_url?: string | null;
  is_verified: boolean;
  is_private?: boolean;
  is_online: boolean;
  last_seen_at?: string;
  created_at?: string;
}

export type RelationshipStatus = 'self' | 'friends' | 'outgoing_pending' | 'incoming_pending' | 'none';

export interface FriendDirectoryUser extends PublicProfile {
  relationship_status: RelationshipStatus;
  request_id: string | null;
}

export interface FriendsHubData {
  friends: Array<{ friendship_id: string; since: string; profile: PublicProfile }>;
  incoming: Array<{ request_id: string; created_at: string; profile: PublicProfile }>;
  sent: Array<{ request_id: string; created_at: string; profile: PublicProfile }>;
  blocked: Array<{ block_id: string; blocked_at: string; reason: string | null; profile: PublicProfile }>;
  recent: Array<{ last_interacted_at: string; source: 'chat' | 'call'; is_friend: boolean; profile: PublicProfile }>;
}

export type AccentTheme = 'cobalt' | 'violet' | 'emerald' | 'amber' | 'rose' | 'titanium';
export type BubbleStyle = 'modern' | 'classic' | 'minimal' | 'glass';
export type FontScale = 'sm' | 'md' | 'lg';

export interface DigitalCardConfig {
  showBio?: boolean;
  showUid?: boolean;
  showVerified?: boolean;
  accent?: AccentTheme;
  tagline?: string;
}

export interface BlockedDirectoryEntry {
  block_id: string;
  blocked_at: string;
  reason: string;
  profile: PublicProfile;
}

export interface Profile {
  id: string;
  zunivo_uid: string;
  username: string;
  username_confirmed: boolean;
  username_updated_at: string | null;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  cover_url: string | null;
  phone_e164: string | null;
  phone_verified: boolean;
  email: string | null;
  email_verified: boolean;
  date_of_birth: string | null;
  country_code: string | null;
  role: UserRole;
  is_verified: boolean;
  is_private: boolean;
  is_suspended: boolean;
  online_status_visibility: 'everyone' | 'contacts' | 'nobody';
  last_seen_visibility: 'everyone' | 'contacts' | 'nobody';
  read_receipts_enabled: boolean;
  message_privacy: 'everyone' | 'followers' | 'contacts';
  call_privacy: 'everyone' | 'contacts' | 'nobody';
  theme_preference: 'dark' | 'light' | 'amoled' | 'system';
  dashboard_wallpaper?: string;
  chat_wallpaper?: string;
  chat_wallpaper_opacity?: number;
  accent_theme?: AccentTheme;
  bubble_style?: BubbleStyle;
  chat_bg_dim?: number;
  font_scale?: FontScale;
  preferred_language?: string;
  ai_memory_opt_in?: boolean;
  digital_card_config?: DigitalCardConfig;
  subscription_tier: SubscriptionTier;
  is_online: boolean;
  last_seen_at: string;
  created_at: string;
}

export interface Conversation {
  id: string;
  type: 'direct' | 'group';
  title: string | null;
  description: string | null;
  avatar_url: string | null;
  created_by: string | null;
  invite_code: string | null;
  is_e2ee_enabled: boolean;
  disappearing_ttl_seconds: number | null;
  group_permissions: Record<string, string>;
  last_message_at: string;
  created_at: string;
  participants?: Array<{
    user_id: string;
    role: 'owner' | 'admin' | 'member';
    status: 'accepted' | 'request' | 'declined';
    is_muted: boolean;
    is_archived: boolean;
    is_pinned: boolean;
    unread_count: number;
    cleared_at?: string | null;
    deleted_at?: string | null;
    chat_wallpaper?: string | null;
    profile?: PublicProfile;
  }>;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_device_id: string | null;
  message_type: 'text' | 'voice' | 'image' | 'video' | 'document' | 'system' | 'call_log' | 'contact' | 'location' | 'live_location' | 'poll';
  body: string | null;
  ciphertext: string | null;
  iv: string | null;
  ephemeral_pub_jwk: JsonWebKey | null;
  is_e2ee: boolean;
  key_version: number;
  media_url: string | null;
  media_storage_path?: string | null;
  media_mime_type: string | null;
  media_size_bytes: number | null;
  media_duration_ms: number | null;
  media_filename: string | null;
  is_view_once?: boolean;
  view_once_opened_at?: string | null;
  view_once_opened_by?: string | null;
  reply_to_id: string | null;
  forwarded_from_id: string | null;
  is_edited: boolean;
  edited_at: string | null;
  is_pinned: boolean;
  deleted_for_everyone_at: string | null;
  deleted_for_users: string[];
  expires_at: string | null;
  metadata?: Record<string, unknown>;
  created_at: string;
  sender?: Profile;
  reactions?: Array<{ id: string; user_id: string; emoji: string }>;
  receipts?: Array<{ user_id: string; delivered_at?: string | null; read_at: string | null }>;
  // Client-side optimistic reconciliation fields (never sent to DB)
  _clientKey?: string;
  _optimisticStatus?: 'sending' | 'failed';
  _plainPreview?: string;
}

export interface CallRecord {
  id: string;
  conversation_id: string | null;
  host_id: string;
  co_host_ids: string[];
  call_type: 'voice_1to1' | 'video_1to1' | 'group_voice' | 'group_video' | 'audio_room';
  title: string | null;
  room_code: string;
  livekit_room_name: string;
  status: 'scheduled' | 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'busy';
  max_participants: number;
  waiting_room_enabled: boolean;
  audio_only_fallback: boolean;
  is_locked?: boolean;
  allow_participant_unmute?: boolean;
  allow_participant_camera?: boolean;
  screen_sharer_id?: string | null;
  is_reusable_room?: boolean;
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  host?: Profile;
}

export interface CallParticipantInfo {
  user_id: string;
  role: 'host' | 'co_host' | 'speaker' | 'participant';
  status: 'invited' | 'waiting' | 'joined' | 'left' | 'missed' | 'removed' | 'declined' | 'busy';
  is_muted: boolean;
  is_camera_off: boolean;
  is_screen_sharing: boolean;
  is_hand_raised?: boolean;
  unmute_requested?: boolean;
  camera_requested?: boolean;
  network_quality: 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';
  joined_at: string | null;
  profile: PublicProfile;
}

export interface CallSessionData {
  call: CallRecord;
  participants: CallParticipantInfo[];
}

export interface CallHistoryItem {
  id: string;
  call_type: CallRecord['call_type'];
  title: string | null;
  status: CallRecord['status'];
  host_id: string;
  direction: 'outgoing' | 'incoming';
  is_group: boolean;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  duration_seconds: number;
  peers: Array<PublicProfile & { participant_status: string }>;
}

export interface StorageSummary {
  messages_sent: number;
  chat_media_files: number;
  chat_media_bytes: number;
  posts_count: number;
  clips_count: number;
  stories_count: number;
  backups_count: number;
  backups_bytes: number;
  total_tracked_bytes: number;
}

export interface UserDeviceRecord {
  id: string;
  user_id: string;
  device_name: string;
  platform: string;
  device_fingerprint: string;
  device_type: 'primary' | 'linked_mobile' | 'linked_desktop' | 'linked_web' | 'linked_tablet';
  is_primary: boolean;
  link_status: 'active' | 'pending_approval' | 'revoked';
  e2ee_identity_pub_jwk: JsonWebKey | null;
  e2ee_key_fingerprint: string | null;
  key_id?: string | null;
  key_version?: number;
  is_trusted: boolean;
  approved_by_device_id: string | null;
  approved_at: string | null;
  last_active_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface UserDeviceKeyHistoryRecord {
  id: string;
  user_id: string;
  device_id: string | null;
  device_fingerprint: string | null;
  key_version: number;
  key_id: string;
  public_jwk: JsonWebKey;
  key_fingerprint: string | null;
  status: 'active' | 'superseded' | 'revoked';
  created_at: string;
  superseded_at: string | null;
}

export interface UserKeyBackupRecord {
  id: string;
  user_id: string;
  backup_version: number;
  kdf_algorithm: 'PBKDF2-SHA-256';
  kdf_iterations: number;
  salt_b64: string;
  iv_b64: string;
  ciphertext_b64: string;
  integrity_mac_b64: string;
  key_count: number;
  cek_count: number;
  key_fingerprints: string[];
  created_by_device_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeviceLinkSession {
  id: string;
  user_id: string;
  pairing_code: string;
  qr_token: string;
  requesting_device_id: string | null;
  requesting_device_fingerprint: string;
  requesting_device_name: string;
  requesting_platform: string;
  requesting_pub_jwk: JsonWebKey;
  requesting_key_fingerprint: string | null;
  approving_device_id: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'completed';
  encrypted_key_sync_bundle: Record<string, unknown> | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface BroadcastChannel {
  id: string;
  owner_id: string;
  username: string;
  name: string;
  description: string;
  avatar_url: string | null;
  cover_url: string | null;
  is_public: boolean;
  invite_code: string;
  subscriber_count: number;
  allow_comments: boolean;
  created_at: string;
}

export interface ChannelPost {
  id: string;
  channel_id: string;
  author_id: string;
  body: string;
  media_url: string | null;
  media_type: 'image' | 'video' | 'document' | null;
  media_filename: string | null;
  is_pinned: boolean;
  views_count: number;
  created_at: string;
}

export interface ScheduledMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  scheduled_for: string;
  status: 'pending' | 'sent' | 'cancelled';
  created_at: string;
}

export interface VaultItem {
  id: string;
  owner_id: string;
  title: string;
  folder: string;
  storage_path: string | null;
  mime_type: string | null;
  size_bytes: number;
  notes: string;
  created_at: string;
}

export interface CollabBoard {
  id: string;
  owner_id: string;
  title: string;
  board_type: 'note' | 'checklist' | 'tasks';
  content: string;
  collaborator_ids: string[];
  updated_at: string;
  created_at: string;
}

export interface CollabItem {
  id: string;
  board_id: string;
  author_id: string;
  label: string;
  is_done: boolean;
  status: 'todo' | 'doing' | 'done';
  created_at: string;
}

export interface ZunivoSpace {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  theme_accent: string;
  is_private: boolean;
  member_ids: string[];
  created_at: string;
}

export interface Post {
  id: string;
  author_id: string;
  community_id: string | null;
  post_type: 'text' | 'photo' | 'multi_photo' | 'video' | 'poll';
  content: string;
  media_urls: string[];
  hashtags: string[];
  mentions: string[];
  visibility: 'public' | 'followers' | 'private';
  likes_count: number;
  comments_count: number;
  shares_count: number;
  created_at: string;
  author?: Profile;
}

export interface Clip {
  id: string;
  author_id: string;
  video_url: string;
  cover_url: string | null;
  caption: string;
  hashtags: string[];
  licensed_audio_id: string | null;
  aspect_ratio: '9:16' | '4:5' | '1:1' | '16:9';
  trim_start_ms: number;
  trim_end_ms: number | null;
  duration_ms: number | null;
  filter_preset: string;
  is_draft: boolean;
  views_count: number;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  saves_count: number;
  created_at: string;
  author?: Profile;
}

export interface Story {
  id: string;
  author_id: string;
  story_type: 'photo' | 'video' | 'text';
  media_url: string | null;
  media_storage_path?: string | null;
  text_content: string | null;
  background_style: string | null;
  stickers: Array<{ label: string; x: number; y: number }>;
  mentions: string[];
  privacy: 'everyone' | 'followers' | 'close_friends' | 'contacts' | 'contacts_except' | 'only_share_with';
  allowed_viewer_ids?: string[];
  excluded_viewer_ids?: string[];
  highlight_title: string | null;
  is_archived: boolean;
  expires_at: string;
  created_at: string;
  author?: Profile;
}

export interface LiveStream {
  id: string;
  host_id: string;
  title: string;
  description: string;
  category: string;
  visibility: 'public' | 'private' | 'followers';
  status: 'scheduled' | 'live' | 'ended';
  ingest_protocol: 'whip_hls' | 'rtmp_hls' | 'livekit_egress';
  playback_url: string | null;
  viewer_count: number;
  peak_viewers: number;
  moderator_ids: string[];
  guest_ids: string[];
  scheduled_at: string | null;
  started_at: string | null;
  created_at: string;
  host?: Profile;
}

export interface Community {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  avatar_url: string | null;
  visibility: 'public' | 'private';
  requires_approval: boolean;
  owner_id: string;
  member_count: number;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  recipient_id: string;
  actor_id: string | null;
  category: string;
  title: string;
  body: string;
  deep_link: string | null;
  dedupe_key?: string | null;
  metadata?: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPreferences {
  user_id?: string;
  push_enabled: boolean;
  messages_enabled: boolean;
  group_messages_enabled: boolean;
  calls_enabled: boolean;
  voice_calls_enabled: boolean;
  video_calls_enabled: boolean;
  missed_calls_enabled: boolean;
  friend_requests_enabled: boolean;
  other_activity_enabled: boolean;
  social_enabled: boolean;
  stories_enabled: boolean;
  live_enabled: boolean;
  communities_enabled: boolean;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  previews_enabled: boolean;
  lockscreen_previews_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  timezone_offset_minutes: number;
  voice_ringtone?: string;
  video_ringtone?: string;
  message_tone?: string;
  group_tone?: string;
  custom_sound_name?: string | null;
}

export interface AiMemoryEntry {
  id: string;
  user_id: string;
  category: 'preference' | 'project' | 'contact_note' | 'goal' | 'other';
  title: string;
  content: string;
  source: 'manual' | 'assistant_confirmed';
  created_at: string;
  updated_at: string;
}

export interface CollabCanvasStroke {
  id: string;
  board_id: string;
  author_id: string;
  kind: 'stroke' | 'rect' | 'circle' | 'sticky' | 'comment';
  color: string;
  stroke_width: number;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface MeetingNoteRecord {
  id: string;
  call_id: string | null;
  owner_id: string;
  title: string;
  participant_consent_confirmed: boolean;
  transcript: string;
  summary: string;
  action_items: Array<{ text: string; owner?: string; done?: boolean }>;
  decisions: string[];
  created_at: string;
  updated_at: string;
}

export interface EventRsvp {
  id: string;
  event_id: string;
  user_id: string;
  status: 'going' | 'interested' | 'not_going';
  created_at: string;
}

export interface EventQaItem {
  id: string;
  event_id: string;
  author_id: string;
  question: string;
  answer: string | null;
  upvotes: number;
  created_at: string;
}

export interface LifeTimelineEntry {
  id: string;
  user_id: string;
  title: string;
  body: string;
  milestone_date: string;
  category: 'milestone' | 'memory' | 'photo' | 'note' | 'achievement';
  media_url: string | null;
  mood: string | null;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface DeviceShareDrop {
  id: string;
  user_id: string;
  source_device_id: string | null;
  target_device_id: string | null;
  item_type: 'text' | 'link' | 'note' | 'file';
  title: string;
  content: string | null;
  file_url: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  is_consumed: boolean;
  expires_at: string;
  created_at: string;
}

export interface SecurityAuditEvent {
  id: string;
  user_id: string;
  event_type: string;
  summary: string;
  device_label: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface PersonalReminder {
  id: string;
  user_id: string;
  title: string;
  notes: string | null;
  due_at: string | null;
  status: 'pending' | 'done' | 'dismissed';
  priority: 'low' | 'normal' | 'high';
  created_at: string;
}
