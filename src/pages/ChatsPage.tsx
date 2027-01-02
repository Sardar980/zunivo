import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  Ban,
  BarChart2,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  CircleDot,
  Clock,
  Contact,
  Copy,
  Download,
  Edit3,
  Eraser,
  Eye,
  EyeOff,
  FileText,
  Forward,
  Image as ImageIcon,
  Info,
  KeyRound,
  Lock,
  MapPin,
  Megaphone,
  MessageSquarePlus,
  Mic,
  Navigation,
  Palette,
  Paperclip,
  Phone,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Square,
  Star,
  Trash2,
  User,
  Users,
  Video,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useTheme } from '../contexts/ThemeContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { getWallpaperSurfaceStyle, resolveWallpaperPreset } from '../lib/wallpapers';
import { dispatchVerifiedNotification, setActiveConversationTracker } from '../lib/notifications';
import { setAndroidActiveConversation } from '../lib/nativeBridge';
import {
  confirmOptimisticMessage,
  formatMessagePreview,
  formatRelativeChatTime,
  getStableMessageKey,
  makeClientMessageKey,
  markOptimisticFailed,
  reconcileMessagesWithServer,
  upsertRealtimeMessage,
} from '../lib/chatOptimistic';
import {
  getCachedConversationMessages,
  getCachedDecryptedMap,
  loadAllChatDrafts,
  loadChatDraft,
  loadConversationScrollTop,
  saveChatDraft,
  saveConversationScrollTop,
  saveLastRoute,
  setCachedConversationMessages,
  setCachedDecryptedMap,
} from '../lib/sessionPersistence';
import {
  computeSafetyNumber,
  decryptMessageMultiDevice,
  decryptMessageText,
  decryptWithRawAesKeyB64,
  deriveSharedAesKeyWithRaw,
  encryptChatBackup,
  encryptMessageMultiDevice,
  loadRememberedMessageCeks,
  loadRememberedV1ConversationKeys,
  rememberMessageCek,
  rememberV1ConversationKey,
  type AuthorizedTargetDevice,
  type E2eeV2Metadata,
} from '../lib/e2ee';
import {
  canDeleteMessageForEveryone,
  extractSendableMessageText,
  hasSendableMessageContent,
  isEmojiOnlyMessage,
} from '../lib/messageComposer';
import {
  decryptMediaBlobMultiDevice,
  encryptMediaBlobMultiDevice,
  optimizeImageFile,
  type E2eeMediaMetadata,
} from '../lib/e2eeMedia';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmojiPickerPopover, QUICK_REACTIONS } from '../components/EmojiPickerPopover';
import { MediaGalleryComposerModal, type StagedMediaItem } from '../components/MediaGalleryComposerModal';
import { MediaLightboxModal, type ActiveLightboxMedia } from '../components/MediaLightboxModal';
import { ReportModal } from '../components/ReportModal';
import { VoiceMessagePlayer } from '../components/VoiceMessagePlayer';
import { VoiceRecorderBar, type RecordedVoiceDraft } from '../components/VoiceRecorderBar';
import { WallpaperPickerModal } from '../components/WallpaperPickerModal';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { BubbleStyle, Conversation, FriendDirectoryUser, Message, PublicProfile } from '../types/database';

type FilterTab = 'all' | 'unread' | 'groups' | 'requests' | 'archived' | 'starred';

type PendingConfirm =
  | { kind: 'delete_for_me'; msg: Message }
  | { kind: 'delete_for_everyone'; msg: Message }
  | { kind: 'clear_chat'; conv: Conversation }
  | { kind: 'delete_chat'; conv: Conversation }
  | { kind: 'block_peer'; peerId: string; peerUsername: string }
  | null;

interface LatestPreviewInfo {
  preview: string;
  createdAt: string;
  senderId: string;
}

const E2EE_RECOVERY_LABELS = {
  RECOVERING: 'Recovering message encryption keys…',
  AWAITING_APPROVAL: 'Waiting for approval from your trusted device',
  UNAVAILABLE: 'Recovery unavailable — original key not found',
} as const;

function isPlaceholderDecryptedText(val: string | undefined | null): boolean {
  if (!val) return true;
  return (
    val.startsWith('[Encrypted') ||
    val === E2EE_RECOVERY_LABELS.RECOVERING ||
    val === E2EE_RECOVERY_LABELS.AWAITING_APPROVAL ||
    val === E2EE_RECOVERY_LABELS.UNAVAILABLE
  );
}

function getBubbleRadius(style: BubbleStyle, isMine: boolean): string {
  switch (style) {
    case 'classic':
      return isMine ? '10px 10px 2px 10px' : '10px 10px 10px 2px';
    case 'minimal':
      return '8px';
    case 'glass':
      return isMine ? '18px 18px 6px 18px' : '18px 18px 18px 6px';
    default:
      return isMine ? '16px 16px 4px 16px' : '16px 16px 16px 4px';
  }
}

export const ChatsPage: React.FC = () => {
  const { user, profile, e2eeKeys, deviceId, deviceLinkStatus, e2eeReady, keySyncVersion, syncKeysToOwnActiveDevices } = useAuth();
  const { startDirectCall, startGroupCall } = useCall();
  const { resolved, appearance } = useTheme();
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [mediaGalleryOpen, setMediaGalleryOpen] = useState(false);
  const [stagedMedia, setStagedMedia] = useState<StagedMediaItem[]>([]);
  const [mediaSending, setMediaSending] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<ActiveLightboxMedia | null>(null);
  const [decryptedMediaUrls, setDecryptedMediaUrls] = useState<Record<string, string>>({});
  const [voiceRecorderOpen, setVoiceRecorderOpen] = useState(false);
  const [voiceSending, setVoiceSending] = useState(false);
  const [viewOnceOpeningId, setViewOnceOpeningId] = useState<string | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [latestPreviewMap, setLatestPreviewMap] = useState<Record<string, LatestPreviewInfo>>({});
  const [draftsMap, setDraftsMap] = useState<Record<string, string>>(() => loadAllChatDrafts());
  const [starredConvIds, setStarredConvIds] = useState<Set<string>>(new Set());
  const [starredMsgIds, setStarredMsgIds] = useState<Set<string>>(new Set());
  const [activeConvId, setActiveConvId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('c') : null,
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [msgSearch, setMsgSearch] = useState('');
  const [showInfo, setShowInfo] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  // Initial load vs silent background refresh (eliminates skeleton flicker permanently)
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [initialLoadingMsgs, setInitialLoadingMsgs] = useState(false);
  const [syncingBg, setSyncingBg] = useState(false);
  const [unseenCount, setUnseenCount] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

  // Rich Attachment Modals
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduleBody, setScheduleBody] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactQuery, setContactQuery] = useState('');
  const [contactResults, setContactResults] = useState<FriendDirectoryUser[]>([]);
  const [liveLocSharing, setLiveLocSharing] = useState<{ messageId: string; watchId: number; expiresAt: number } | null>(null);

  // Modals
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatMode, setNewChatMode] = useState<'direct' | 'group'>('direct');
  const [userSearch, setUserSearch] = useState('');
  const [foundUsers, setFoundUsers] = useState<FriendDirectoryUser[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<PublicProfile[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [reportTarget, setReportTarget] = useState<{ type: 'user' | 'message'; id: string; label: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const holdRecordTimerRef = useRef<number | null>(null);
  const holdStartedRef = useRef(false);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const uploadCancelRef = useRef(false);
  const ownDeviceKeySyncTimerRef = useRef<number | null>(null);
  const decryptedMediaUrlsRef = useRef<Record<string, string>>({});
  const sharedKeyCacheRef = useRef<Record<string, CryptoKey>>({});
  const authorizedDevicesCacheRef = useRef<Record<string, { fetchedAt: number; devices: AuthorizedTargetDevice[] }>>({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const activeConvRef = useRef<Conversation | null>(null);
  const activeConvIdRef = useRef<string | null>(activeConvId);
  const chatChannelRef = useRef<RealtimeChannel | null>(null);
  const lastTypingSentAtRef = useRef(0);
  const hasLoadedConvsOnceRef = useRef(false);
  const convReloadTimerRef = useRef<number | null>(null);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  useEffect(() => {
    activeConvRef.current = activeConv;
  }, [activeConv]);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  const myActiveParticipant = useMemo(
    () => activeConv?.participants?.find((p) => p.user_id === user?.id) ?? null,
    [activeConv, user?.id],
  );

  // Sync active conversation ID to native Android suppressor, URL query, and sessionPersistence
  useEffect(() => {
    setActiveConversationTracker(activeConvId ?? '');
    void setAndroidActiveConversation(activeConvId ?? '');
    if (typeof window !== 'undefined') {
      const targetUrl = activeConvId ? `/chats?c=${encodeURIComponent(activeConvId)}` : '/chats';
      if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
        window.history.replaceState(null, '', targetUrl);
      }
      saveLastRoute(targetUrl);
    }
    return () => {
      setActiveConversationTracker('');
      void setAndroidActiveConversation('');
    };
  }, [activeConvId]);

  // Load saved draft whenever switching conversations
  useEffect(() => {
    if (!activeConvId) {
      setComposerText('');
      return;
    }
    setComposerText(loadChatDraft(activeConvId));
    setReplyTo(null);
    setEditingMsg(null);
    setAttachMenuOpen(false);
    setComposerEmojiOpen(false);
    setUnseenCount(0);
  }, [activeConvId]);

  // Clean up any active live-location geolocation watcher on unmount
  useEffect(() => {
    return () => {
      if (liveLocSharing && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(liveLocSharing.watchId);
      }
    };
  }, [liveLocSharing]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    requestAnimationFrame(() => {
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior });
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior });
      }
      isNearBottomRef.current = true;
      setUnseenCount(0);
    });
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || !activeConvIdRef.current) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setUnseenCount(0);
    }
    saveConversationScrollTop(activeConvIdRef.current, el.scrollTop);
  }, []);

  const loadConversations = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user?.id) {
      setLoadingConvs(false);
      return;
    }
    const silent = opts?.silent ?? hasLoadedConvsOnceRef.current;
    if (!silent) setLoadingConvs(true);

    const [{ data: partRows }, { data: starRows }] = await Promise.all([
      supabase
        .from('conversation_participants')
        .select('conversation_id, role, status, is_muted, is_archived, is_pinned, unread_count, cleared_at, deleted_at, chat_wallpaper')
        .eq('user_id', user.id)
        .is('deleted_at', null),
      supabase
        .from('starred_messages')
        .select('message_id, messages(conversation_id)')
        .eq('user_id', user.id),
    ]);

    const sMsgSet = new Set<string>();
    const sConvSet = new Set<string>();
    for (const row of (starRows ?? []) as unknown as Array<{ message_id: string; messages?: { conversation_id?: string } | null }>) {
      sMsgSet.add(row.message_id);
      if (row.messages?.conversation_id) sConvSet.add(row.messages.conversation_id);
    }
    setStarredMsgIds(sMsgSet);
    setStarredConvIds(sConvSet);

    const convIds = (partRows ?? []).map((p) => p.conversation_id);
    if (convIds.length === 0) {
      setConversations([]);
      hasLoadedConvsOnceRef.current = true;
      setLoadingConvs(false);
      return;
    }

    const [{ data: convData }, { data: allParts }, { data: recentMsgs }] = await Promise.all([
      supabase
        .from('conversations')
        .select('*')
        .in('id', convIds)
        .order('last_message_at', { ascending: false }),
      supabase
        .from('conversation_participants')
        .select('conversation_id, user_id, role, status, is_muted, is_archived, is_pinned, unread_count, cleared_at, deleted_at, chat_wallpaper')
        .in('conversation_id', convIds),
      supabase
        .from('messages')
        .select('id, conversation_id, sender_id, message_type, body, is_e2ee, is_view_once, view_once_opened_at, deleted_for_everyone_at, media_filename, created_at')
        .in('conversation_id', convIds)
        .order('created_at', { ascending: false })
        .limit(Math.min(convIds.length * 4, 160)),
    ]);

    // Build latest-message preview per conversation (WhatsApp inbox style)
    const previewMap: Record<string, LatestPreviewInfo> = {};
    for (const rm of (recentMsgs ?? []) as unknown as Array<
      Pick<Message, 'id' | 'conversation_id' | 'sender_id' | 'message_type' | 'body' | 'is_e2ee' | 'is_view_once' | 'view_once_opened_at' | 'deleted_for_everyone_at' | 'media_filename' | 'created_at'>
    >) {
      if (!previewMap[rm.conversation_id]) {
        const cachedDec = getCachedDecryptedMap(rm.conversation_id)[rm.id];
        previewMap[rm.conversation_id] = {
          preview: formatMessagePreview(rm, cachedDec),
          createdAt: rm.created_at,
          senderId: rm.sender_id,
        };
      }
    }
    setLatestPreviewMap((prev) => ({ ...prev, ...previewMap }));

    const profMap = await fetchPublicProfilesMap((allParts ?? []).map((p) => p.user_id));

    const enriched: Conversation[] = (convData ?? []).map((c) => ({
      ...(c as Conversation),
      participants: (allParts ?? [])
        .filter((p) => p.conversation_id === c.id)
        .map((p) => ({
          user_id: p.user_id,
          role: p.role as 'owner' | 'admin' | 'member',
          status: p.status as 'accepted' | 'request' | 'declined',
          is_muted: p.is_muted,
          is_archived: p.is_archived,
          is_pinned: p.is_pinned,
          unread_count: p.unread_count,
          cleared_at: p.cleared_at,
          deleted_at: p.deleted_at,
          chat_wallpaper: p.chat_wallpaper,
          profile: profMap[p.user_id],
        })),
    }));

    // Sort pinned conversations first, then most recent activity
    enriched.sort((a, b) => {
      const aPinned = a.participants?.find((p) => p.user_id === user.id)?.is_pinned ? 1 : 0;
      const bPinned = b.participants?.find((p) => p.user_id === user.id)?.is_pinned ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      return Date.parse(b.last_message_at) - Date.parse(a.last_message_at);
    });

    setConversations(enriched);
    hasLoadedConvsOnceRef.current = true;
    setLoadingConvs(false);
  }, [user?.id]);

  const scheduleSilentConvReload = useCallback(() => {
    if (convReloadTimerRef.current) {
      window.clearTimeout(convReloadTimerRef.current);
    }
    convReloadTimerRef.current = window.setTimeout(() => {
      void loadConversations({ silent: true });
    }, 350);
  }, [loadConversations]);

  useEffect(() => {
    void loadConversations({ silent: false });
    return () => {
      if (convReloadTimerRef.current) window.clearTimeout(convReloadTimerRef.current);
    };
  }, [loadConversations]);

  // Realtime conversation list updates (debounced & silent — never flashes skeletons)
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`conv-list:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_participants', filter: `user_id=eq.${user.id}` }, () => {
        scheduleSilentConvReload();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, () => {
        scheduleSilentConvReload();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, scheduleSilentConvReload]);

  // Deliver any due scheduled Time Capsule messages when opening chats or resuming
  useEffect(() => {
    if (!user?.id) return;
    const runDeliver = () => {
      void supabase.rpc('deliver_due_scheduled_messages');
    };
    runDeliver();
    const interval = window.setInterval(runDeliver, 30000);
    return () => window.clearInterval(interval);
  }, [user?.id]);

  // Fetch ALL active authorized E2EE devices across all participants in a conversation (used for encrypting NEW outgoing messages)
  const fetchAuthorizedDevices = useCallback(
    async (convId: string, forceRefresh = false): Promise<AuthorizedTargetDevice[]> => {
      if (!convId || !user?.id) return [];
      const cached = authorizedDevicesCacheRef.current[convId];
      if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 25_000) {
        return cached.devices;
      }
      const { data, error } = await supabase.rpc('get_conversation_authorized_devices', {
        p_conversation_id: convId,
      });
      if (error || !Array.isArray(data)) {
        return cached?.devices ?? [];
      }
      const mapped: AuthorizedTargetDevice[] = (
        data as Array<{
          device_id: string;
          user_id: string;
          e2ee_identity_pub_jwk: JsonWebKey | null;
        }>
      )
        .filter((d) => Boolean(d.device_id && d.e2ee_identity_pub_jwk?.x && d.e2ee_identity_pub_jwk?.y))
        .map((d) => ({
          deviceId: d.device_id,
          userId: d.user_id,
          publicJwk: d.e2ee_identity_pub_jwk as JsonWebKey,
          status: 'active',
        }));
      authorizedDevicesCacheRef.current[convId] = { fetchedAt: Date.now(), devices: mapped };
      return mapped;
    },
    [user?.id],
  );

  // Fetch BOTH active AND historical/superseded public keys of conversation participants (used ONLY for decrypting historical messages)
  const fetchKeyDirectory = useCallback(
    async (convId: string): Promise<AuthorizedTargetDevice[]> => {
      if (!convId || !user?.id) return [];
      const { data, error } = await supabase.rpc('get_conversation_key_directory', {
        p_conversation_id: convId,
      });
      if (error || !Array.isArray(data)) {
        return fetchAuthorizedDevices(convId);
      }
      return (
        data as Array<{
          device_id: string | null;
          user_id: string;
          e2ee_identity_pub_jwk: JsonWebKey | null;
          status?: 'active' | 'superseded' | 'revoked';
        }>
      )
        .filter((d) => Boolean(d.e2ee_identity_pub_jwk?.x && d.e2ee_identity_pub_jwk?.y))
        .map((d) => ({
          deviceId: d.device_id ?? '',
          userId: d.user_id,
          publicJwk: d.e2ee_identity_pub_jwk as JsonWebKey,
          status: d.status ?? 'active',
        }));
    },
    [user?.id, fetchAuthorizedDevices],
  );

  // Decrypt a single E2EE message supporting Multi-Device E2EE v2 envelopes, full local historical Keyring,
  // ECDH-synced v2 CEKs + v1 conversation keys, and historical public key directory lookup.
  const decryptSingleE2eeMessage = useCallback(
    async (
      m: Message,
      convId: string,
      keyDirectory: AuthorizedTargetDevice[],
      rememberedCeks: Record<string, string>,
      rememberedV1ConvKeys: Record<string, string>,
    ): Promise<string | null> => {
      if (!m.is_e2ee || !m.ciphertext || !m.iv || !user?.id) return null;
      if (!e2eeKeys || !e2eeReady) {
        return E2EE_RECOVERY_LABELS.RECOVERING;
      }

      const localKeyring = e2eeKeys.historicalKeys?.length
        ? e2eeKeys.historicalKeys
        : [{ deviceId, privateKey: e2eeKeys.privateKey, keyId: e2eeKeys.keyId ?? 'active' }];

      // 1. Multi-Device E2EE v2 envelope path (tries active key + ALL historical/restored local keys + synced CEKs)
      const meta = (m.metadata ?? {}) as { e2ee_v2?: E2eeV2Metadata };
      if (meta.e2ee_v2 && meta.e2ee_v2.v === 2) {
        const res = await decryptMessageMultiDevice({
          ciphertextB64: m.ciphertext,
          ivB64: m.iv,
          conversationId: convId,
          myDeviceId: deviceId ?? '',
          myPrivateKey: e2eeKeys.privateKey,
          e2eeV2: meta.e2ee_v2,
          syncedCekB64: rememberedCeks[m.id] ?? null,
          historicalKeys: localKeyring,
        });
        if (res.ok) {
          void rememberMessageCek(user.id, m.id, res.rawCekB64);
          return res.plaintext;
        }
        return deviceLinkStatus === 'pending_approval'
          ? E2EE_RECOVERY_LABELS.AWAITING_APPROVAL
          : E2EE_RECOVERY_LABELS.UNAVAILABLE;
      }

      // 2. Legacy v1 synced conversation keys (ECDH-transferred from Primary Device or restored from Key Backup)
      const convV1Entries = Object.entries(rememberedV1ConvKeys).filter(
        ([tag]) => tag.startsWith(`${convId}:`),
      );
      for (const [, rawAesKeyB64] of convV1Entries) {
        try {
          return await decryptWithRawAesKeyB64(m.ciphertext, m.iv, rawAesKeyB64);
        } catch {
          // Try next synced v1 conversation key
        }
      }

      // 3. Legacy v1 fallback: try sender's ephemeral_pub_jwk, exact sender_device_id key, AND all active+historical peer keys
      //    against EVERY key in our local Device Keyring (active + restored historical keys)!
      const candidateKeys: JsonWebKey[] = [];
      const seenThumbprints = new Set<string>();
      const addCandidate = (jwk: JsonWebKey | null | undefined) => {
        if (!jwk?.x || !jwk?.y) return;
        const k = `${jwk.x}.${jwk.y}`;
        if (!seenThumbprints.has(k)) {
          seenThumbprints.add(k);
          candidateKeys.push(jwk);
        }
      };

      addCandidate((m as unknown as { ephemeral_pub_jwk?: JsonWebKey | null }).ephemeral_pub_jwk);
      if (m.sender_device_id) {
        const exactSenderDev = keyDirectory.find((d) => d.deviceId === m.sender_device_id);
        addCandidate(exactSenderDev?.publicJwk);
      }
      for (const dev of keyDirectory) {
        if (dev.userId !== user.id) addCandidate(dev.publicJwk);
      }

      for (const localEntry of localKeyring) {
        for (const peerJwk of candidateKeys) {
          try {
            const cacheKey = `${convId}:${localEntry.keyId}:${peerJwk.x}:${peerJwk.y}`;
            let aesKey = sharedKeyCacheRef.current[cacheKey];
            let rawKeyB64: string | null = null;
            if (!aesKey) {
              const derived = await deriveSharedAesKeyWithRaw(localEntry.privateKey, peerJwk, convId);
              aesKey = derived.aesKey;
              rawKeyB64 = derived.rawKeyB64;
              sharedKeyCacheRef.current[cacheKey] = aesKey;
            }
            const plain = await decryptMessageText(m.ciphertext, m.iv, aesKey);
            if (rawKeyB64) {
              void rememberV1ConversationKey(user.id, convId, peerJwk, rawKeyB64);
            }
            return plain;
          } catch {
            // Try next local keyring entry / peer public key
          }
        }
      }

      return deviceLinkStatus === 'pending_approval'
        ? E2EE_RECOVERY_LABELS.AWAITING_APPROVAL
        : E2EE_RECOVERY_LABELS.UNAVAILABLE;
    },
    [deviceId, deviceLinkStatus, e2eeKeys, e2eeReady, user?.id],
  );

  /**
   * ZERO-FLICKER MESSAGE LOADER:
   * - Depends ONLY on stable primitives (`user?.id`, `profile?.read_receipts_enabled`, `fetchAuthorizedDevices`, `decryptSingleE2eeMessage`, `e2eeKeys`),
   *   NEVER on the `activeConv` object reference!
   * - Only shows initial loading skeleton when `!silent` AND the conversation has no cached messages yet.
   * - Merges server messages with in-flight/failed optimistic messages preserving `_clientKey`.
   * - Only resets `unread_count = 0` if `unread_count > 0` to eliminate the Realtime feedback loop.
   */
  const fetchMessagesForConversation = useCallback(
    async (convId: string, opts?: { silent?: boolean; forceScrollBottom?: boolean }) => {
      if (!convId || !user?.id) return;
      const cached = getCachedConversationMessages(convId);
      const silent = opts?.silent ?? Boolean(cached && cached.length > 0);

      if (!silent) {
        setInitialLoadingMsgs(true);
      } else {
        setSyncingBg(true);
      }

      const { data, error } = await supabase
        .from('messages')
        .select('*, reactions:message_reactions(id,user_id,emoji), receipts:message_receipts(user_id,delivered_at,read_at)')
        .eq('conversation_id', convId)
        .order('created_at', { ascending: true })
        .limit(200);

      if (convId !== activeConvIdRef.current) {
        return; // User switched chats while request was in flight
      }

      if (error) {
        setFeedback({ type: 'danger', text: `Failed to sync messages: ${error.message}` });
        setInitialLoadingMsgs(false);
        setSyncingBg(false);
        return;
      }

      const rawList = ((data ?? []) as unknown as Message[]).filter(
        (m) => !(m.deleted_for_users ?? []).includes(user.id),
      );
      const senderMap = await fetchPublicProfilesMap(rawList.map((m) => m.sender_id));
      const serverList = rawList.map((m) => ({ ...m, sender: senderMap[m.sender_id] as unknown as Message['sender'] }));

      let nextListSnapshot: Message[] = serverList;
      setMessages((prev) => {
        const reconciled = reconcileMessagesWithServer(prev, serverList);
        nextListSnapshot = reconciled;
        return reconciled;
      });
      setCachedConversationMessages(convId, nextListSnapshot);

      // Update inbox preview immediately with the newest message
      const newest = serverList[serverList.length - 1];
      if (newest) {
        const existingDec = getCachedDecryptedMap(convId)[newest.id];
        setLatestPreviewMap((prev) => ({
          ...prev,
          [convId]: {
            preview: formatMessagePreview(newest, existingDec),
            createdAt: newest.created_at,
            senderId: newest.sender_id,
          },
        }));
      }

      // Decrypt E2EE messages incrementally across ALL active + historical keys (v2 envelopes + ECDH history sync + v1 fallback)
      const convObj = activeConvRef.current;
      const [keyDirectory, rememberedCeks, rememberedV1ConvKeys] = await Promise.all([
        fetchKeyDirectory(convId),
        loadRememberedMessageCeks(user.id),
        loadRememberedV1ConversationKeys(user.id),
      ]);
      const peerDevice =
        keyDirectory.find((d) => d.userId !== user.id && d.status === 'active') ??
        keyDirectory.find((d) => d.userId !== user.id);
      if (e2eeKeys && peerDevice?.publicJwk) {
        computeSafetyNumber(e2eeKeys.publicJwk, peerDevice.publicJwk).then(setSafetyNumber);
      } else if (e2eeKeys) {
        setSafetyNumber(e2eeKeys.fingerprint);
      }

      if (e2eeKeys) {
        const existingDec = { ...getCachedDecryptedMap(convId) };
        let changed = false;
        for (const m of serverList) {
          const prevVal = existingDec[m.id];
          const needsDecrypt =
            m.is_e2ee &&
            m.ciphertext &&
            m.iv &&
            isPlaceholderDecryptedText(prevVal);
          if (needsDecrypt) {
            const plain = await decryptSingleE2eeMessage(
              m,
              convId,
              keyDirectory,
              rememberedCeks,
              rememberedV1ConvKeys,
            );
            if (plain && plain !== prevVal) {
              existingDec[m.id] = plain;
              changed = true;
            }
          }
        }
        if (changed && deviceLinkStatus === 'active') {
          if (ownDeviceKeySyncTimerRef.current) window.clearTimeout(ownDeviceKeySyncTimerRef.current);
          ownDeviceKeySyncTimerRef.current = window.setTimeout(() => {
            void syncKeysToOwnActiveDevices();
          }, 900);
        }
        if (changed || Object.keys(existingDec).length > 0) {
          setCachedDecryptedMap(convId, existingDec);
          setDecryptedMap((prev) => ({ ...prev, ...existingDec }));
          if (newest && newest.is_e2ee && existingDec[newest.id]) {
            setLatestPreviewMap((prev) => ({
              ...prev,
              [convId]: {
                preview: formatMessagePreview(newest, existingDec[newest.id]),
                createdAt: newest.created_at,
                senderId: newest.sender_id,
              },
            }));
          }
        }
      }

      // Only clear unread_count in DB when it is actually > 0 (breaks Realtime feedback loop!)
      const myPart = convObj?.participants?.find((p) => p.user_id === user.id);
      if (myPart && (myPart.unread_count ?? 0) > 0) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  participants: c.participants?.map((p) =>
                    p.user_id === user.id ? { ...p, unread_count: 0 } : p,
                  ),
                }
              : c,
          ),
        );
        void supabase
          .from('conversation_participants')
          .update({ unread_count: 0, last_read_at: new Date().toISOString() })
          .eq('conversation_id', convId)
          .eq('user_id', user.id);
      }

      // Record read receipts only for incoming unread messages
      if (profile?.read_receipts_enabled) {
        const unreadIncoming = serverList
          .filter(
            (m) =>
              m.sender_id !== user.id &&
              !(m.receipts ?? []).some((r) => r.user_id === user.id && r.read_at),
          )
          .slice(-25)
          .map((m) => m.id);
        if (unreadIncoming.length > 0) {
          void supabase.from('message_receipts').upsert(
            unreadIncoming.map((mid) => ({ message_id: mid, user_id: user.id, read_at: new Date().toISOString() })),
            { onConflict: 'message_id,user_id' },
          );
        }
      }

      setInitialLoadingMsgs(false);
      setSyncingBg(false);

      if (opts?.forceScrollBottom) {
        scrollToBottom('auto');
      }
    },
    [user?.id, profile?.read_receipts_enabled, fetchKeyDirectory, decryptSingleE2eeMessage, e2eeKeys, scrollToBottom],
  );

  // Hydrate instantly from cache on conversation switch, then sync quietly in background
  useEffect(() => {
    if (!activeConvId || !user?.id) {
      setMessages([]);
      setInitialLoadingMsgs(false);
      return;
    }

    const cached = getCachedConversationMessages(activeConvId);
    const cachedDec = getCachedDecryptedMap(activeConvId);
    setDecryptedMap(cachedDec);

    if (cached && cached.length > 0) {
      setMessages(cached);
      setInitialLoadingMsgs(false);
      // Restore saved scroll position if user was reading older messages, otherwise snap to bottom
      const savedScroll = loadConversationScrollTop(activeConvId);
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (el) {
          if (savedScroll !== null) {
            el.scrollTop = savedScroll;
            isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          } else {
            el.scrollTop = el.scrollHeight;
            isNearBottomRef.current = true;
          }
        }
      });
      void fetchMessagesForConversation(activeConvId, { silent: true });
    } else {
      setMessages([]);
      void fetchMessagesForConversation(activeConvId, { silent: false, forceScrollBottom: true });
    }
  }, [activeConvId, user?.id, fetchMessagesForConversation]);

  // Automatic silent re-decryption when E2EE initializes, Primary Device approves & delivers ECDH key bundle,
  // or user restores an Encrypted Key Recovery Backup (zero skeleton flicker!)
  useEffect(() => {
    if (!activeConvId || !user?.id || !e2eeReady) return;
    void fetchMessagesForConversation(activeConvId, { silent: true });
  }, [activeConvId, user?.id, e2eeReady, keySyncVersion, fetchMessagesForConversation]);

  // Silent resume sync when Android/browser app returns from background
  useEffect(() => {
    const onResume = () => {
      void loadConversations({ silent: true });
      if (activeConvIdRef.current) {
        void fetchMessagesForConversation(activeConvIdRef.current, { silent: true });
      }
    };
    window.addEventListener('zunivo:app-resumed', onResume);
    return () => window.removeEventListener('zunivo:app-resumed', onResume);
  }, [loadConversations, fetchMessagesForConversation]);

  // Single stable Realtime subscription per activeConvId (never torn down on message send or conversation refresh!)
  useEffect(() => {
    if (!activeConvId || !user?.id) return;
    const ch = supabase
      .channel(`chat-room:${activeConvId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${activeConvId}` },
        async (payload) => {
          const row = payload.new as unknown as Message;
          if (!row?.id || (row.deleted_for_users ?? []).includes(user.id)) return;

          // Decrypt E2EE single incoming message on the fly (Multi-Device v2 + historical keyring + v1 fallback)
          if (row.is_e2ee && row.ciphertext && row.iv) {
            const [keyDir, rememberedCeks, rememberedV1] = await Promise.all([
              fetchKeyDirectory(activeConvId),
              loadRememberedMessageCeks(user.id),
              loadRememberedV1ConversationKeys(user.id),
            ]);
            const plain = await decryptSingleE2eeMessage(row, activeConvId, keyDir, rememberedCeks, rememberedV1);
            if (plain) {
              setDecryptedMap((prev) => {
                const next = { ...prev, [row.id]: plain };
                setCachedDecryptedMap(activeConvId, next);
                return next;
              });
            }
          }

          setMessages((prev) => {
            // If this is our own optimistic message already reconciled or in-flight, upsert cleanly
            const next = upsertRealtimeMessage(prev, row);
            setCachedConversationMessages(activeConvId, next);
            return next;
          });

          setLatestPreviewMap((prev) => ({
            ...prev,
            [activeConvId]: {
              preview: formatMessagePreview(row, getCachedDecryptedMap(activeConvId)[row.id]),
              createdAt: row.created_at,
              senderId: row.sender_id,
            },
          }));

          // WhatsApp-style smart scroll: scroll only if own message OR already near bottom
          if (row.sender_id === user.id || isNearBottomRef.current) {
            scrollToBottom('smooth');
          } else {
            setUnseenCount((c) => c + 1);
          }

          if (row.sender_id !== user.id && profile?.read_receipts_enabled) {
            void supabase.from('message_receipts').upsert(
              [{ message_id: row.id, user_id: user.id, read_at: new Date().toISOString() }],
              { onConflict: 'message_id,user_id' },
            );
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${activeConvId}` },
        (payload) => {
          const row = payload.new as unknown as Message;
          if (!row?.id) return;
          setMessages((prev) => {
            if ((row.deleted_for_users ?? []).includes(user.id)) {
              const filtered = prev.filter((m) => m.id !== row.id);
              setCachedConversationMessages(activeConvId, filtered);
              return filtered;
            }
            const next = upsertRealtimeMessage(prev, row);
            setCachedConversationMessages(activeConvId, next);
            return next;
          });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'message_reactions' },
        () => {
          void fetchMessagesForConversation(activeConvId, { silent: true });
        },
      )
      .on('broadcast', { event: 'typing' }, (payload) => {
        const name = String(payload.payload?.name ?? '');
        if (name && name !== profile?.display_name) {
          setTypingUsers((prev) => (prev.includes(name) ? prev : [...prev, name]));
          window.setTimeout(() => setTypingUsers((prev) => prev.filter((n) => n !== name)), 2500);
        }
      })
      .subscribe();

    chatChannelRef.current = ch;

    return () => {
      chatChannelRef.current = null;
      supabase.removeChannel(ch);
    };
  }, [activeConvId, user?.id, profile?.display_name, profile?.read_receipts_enabled, fetchKeyDirectory, decryptSingleE2eeMessage, fetchMessagesForConversation, scrollToBottom]);

  // Reuse subscribed channel ref for typing indicators (throttled to 1.5s)
  const broadcastTyping = useCallback(() => {
    if (!chatChannelRef.current || !profile?.display_name) return;
    const now = Date.now();
    if (now - lastTypingSentAtRef.current < 1500) return;
    lastTypingSentAtRef.current = now;
    void chatChannelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { name: profile.display_name },
    });
  }, [profile?.display_name]);

  const handleComposerChange = (val: string) => {
    setComposerText(val);
    if (activeConvId) {
      saveChatDraft(activeConvId, val);
      setDraftsMap((prev) => {
        const next = { ...prev };
        if (val.trim()) next[activeConvId] = val;
        else delete next[activeConvId];
        return next;
      });
    }
    broadcastTyping();
  };

  const getReadableMessageText = useCallback(
    (m: Message): string => {
      if (m.deleted_for_everyone_at) return 'This message was deleted';
      if (m._plainPreview) return m._plainPreview;
      if (m.is_e2ee) {
        return (
          decryptedMap[m.id] ??
          (!e2eeReady
            ? E2EE_RECOVERY_LABELS.RECOVERING
            : deviceLinkStatus === 'pending_approval'
              ? E2EE_RECOVERY_LABELS.AWAITING_APPROVAL
              : E2EE_RECOVERY_LABELS.UNAVAILABLE)
        );
      }
      return m.body ?? '';
    },
    [decryptedMap, deviceLinkStatus, e2eeReady],
  );

  // Optimistic message sender with zero flicker, Multi-Device E2EE v2 envelopes, and inline Retry on failure
  const sendTextMessageInternal = async (
    text: string,
    conv: Conversation,
    opts?: { replyToId?: string | null; retryClientKey?: string },
  ) => {
    if (!user?.id) return;
    const clientKey = opts?.retryClientKey || makeClientMessageKey();
    const nowIso = new Date().toISOString();

    const optimisticMsg: Message = {
      id: clientKey,
      conversation_id: conv.id,
      sender_id: user.id,
      sender_device_id: deviceId,
      message_type: 'text',
      body: text,
      ciphertext: null,
      iv: null,
      ephemeral_pub_jwk: null,
      is_e2ee: Boolean(conv.is_e2ee_enabled),
      key_version: 2,
      media_url: null,
      media_mime_type: null,
      media_size_bytes: null,
      media_duration_ms: null,
      media_filename: null,
      reply_to_id: opts?.replyToId ?? null,
      forwarded_from_id: null,
      is_edited: false,
      edited_at: null,
      is_pinned: false,
      deleted_for_everyone_at: null,
      deleted_for_users: [],
      expires_at: conv.disappearing_ttl_seconds
        ? new Date(Date.now() + conv.disappearing_ttl_seconds * 1000).toISOString()
        : null,
      created_at: nowIso,
      reactions: [],
      receipts: [],
      _clientKey: clientKey,
      _optimisticStatus: 'sending',
      _plainPreview: text,
    };

    // 1. Display immediately in UI without waiting for DB round trip
    setMessages((prev) => {
      const exists = prev.some((m) => m._clientKey === clientKey);
      const next = exists
        ? prev.map((m) => (m._clientKey === clientKey ? { ...m, _optimisticStatus: 'sending' as const } : m))
        : [...prev, optimisticMsg];
      setCachedConversationMessages(conv.id, next);
      return next;
    });
    setLatestPreviewMap((prev) => ({
      ...prev,
      [conv.id]: { preview: text, createdAt: nowIso, senderId: user.id },
    }));
    scrollToBottom('smooth');

    try {
      let payload: Record<string, unknown> = {
        conversation_id: conv.id,
        sender_id: user.id,
        sender_device_id: deviceId,
        message_type: 'text',
        reply_to_id: opts?.replyToId ?? null,
        expires_at: optimisticMsg.expires_at,
      };
      let generatedRawCekB64: string | null = null;

      if (conv.is_e2ee_enabled && e2eeKeys && deviceId) {
        const authorizedDevices = await fetchAuthorizedDevices(conv.id, true);
        if (authorizedDevices.length > 0) {
          const enc = await encryptMessageMultiDevice(
            text,
            conv.id,
            deviceId,
            e2eeKeys,
            authorizedDevices,
          );
          generatedRawCekB64 = enc.rawCekB64;
          payload = {
            ...payload,
            is_e2ee: true,
            key_version: 2,
            ephemeral_pub_jwk: e2eeKeys.publicJwk,
            ciphertext: enc.ciphertext,
            iv: enc.iv,
            body: null,
            metadata: { e2ee_v2: enc.e2eeV2 },
          };
        } else {
          payload = { ...payload, is_e2ee: false, body: text };
        }
      } else {
        payload = { ...payload, is_e2ee: false, body: text };
      }

      const { data: insertedMsg, error } = await supabase
        .from('messages')
        .insert(payload)
        .select('*')
        .single();

      if (error || !insertedMsg) {
        setMessages((prev) => {
          const failed = markOptimisticFailed(prev, clientKey);
          setCachedConversationMessages(conv.id, failed);
          return failed;
        });
        setFeedback({ type: 'danger', text: `Send failed: ${error?.message ?? 'Network error'}. Tap Retry on the message.` });
        return;
      }

      const confirmed = insertedMsg as unknown as Message;
      if (confirmed.is_e2ee) {
        if (generatedRawCekB64) {
          void rememberMessageCek(user.id, confirmed.id, generatedRawCekB64);
        }
        setDecryptedMap((prev) => {
          const next = { ...prev, [confirmed.id]: text };
          setCachedDecryptedMap(conv.id, next);
          return next;
        });
      }

      // Reconcile optimistic bubble with confirmed DB row while keeping `_clientKey` stable (zero unmount/flicker!)
      setMessages((prev) => {
        const next = confirmOptimisticMessage(prev, clientKey, {
          ...confirmed,
          reactions: [],
          receipts: [],
        });
        setCachedConversationMessages(conv.id, next);
        return next;
      });

      void supabase.from('conversations').update({ last_message_at: confirmed.created_at }).eq('id', conv.id);
      void dispatchVerifiedNotification({ eventType: 'message', messageId: confirmed.id });
    } catch {
      setMessages((prev) => {
        const failed = markOptimisticFailed(prev, clientKey);
        setCachedConversationMessages(conv.id, failed);
        return failed;
      });
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const domVal = composerInputRef.current?.value;
    const text = extractSendableMessageText(composerText, domVal);
    if (!activeConv || !user?.id || !hasSendableMessageContent(text)) return;

    if (editingMsg) {
      const targetId = editingMsg.id;
      setEditingMsg(null);
      if (composerInputRef.current) composerInputRef.current.value = '';
      handleComposerChange('');
      // Optimistically update edited bubble immediately
      setMessages((prev) => {
        const next = prev.map((m) => (m.id === targetId ? { ...m, body: text, is_edited: true } : m));
        setCachedConversationMessages(activeConv.id, next);
        return next;
      });
      const { error: editErr } = await supabase
        .from('messages')
        .update({ body: text, is_edited: true, edited_at: new Date().toISOString() })
        .eq('id', targetId)
        .eq('sender_id', user.id);
      if (editErr) {
        setFeedback({ type: 'danger', text: `Edit failed: ${editErr.message}` });
        void fetchMessagesForConversation(activeConv.id, { silent: true });
      }
      return;
    }

    const replyId = replyTo?.id ?? null;
    if (composerInputRef.current) {
      composerInputRef.current.value = '';
      composerInputRef.current.style.height = 'auto';
    }
    handleComposerChange('');
    setReplyTo(null);
    await sendTextMessageInternal(text, activeConv, { replyToId: replyId });
  };

  // Rich Attachment: Share Location / Live Location
  const handleShareLocation = async (isLive: boolean) => {
    if (!activeConv || !user?.id) return;
    if (!navigator.geolocation) {
      setFeedback({ type: 'danger', text: 'Geolocation is not supported on this browser/device.' });
      return;
    }
    if (isLive) {
      const ok = window.confirm(
        'Share your live location with this conversation for 15 minutes? You can stop sharing at any time.',
      );
      if (!ok) return;
    }
    setAttachMenuOpen(false);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const expiresAt = isLive ? Date.now() + 15 * 60 * 1000 : null;
        const { data: ins, error } = await supabase
          .from('messages')
          .insert({
            conversation_id: activeConv.id,
            sender_id: user.id,
            message_type: isLive ? 'live_location' : 'location',
            body: isLive ? `Live location (${lat}, ${lng})` : `Shared location (${lat}, ${lng})`,
            metadata: { lat, lng, accuracy: Math.round(pos.coords.accuracy), live: isLive, expires_at: expiresAt, active: isLive },
          })
          .select('*')
          .single();
        if (error || !ins) {
          setFeedback({ type: 'danger', text: error?.message ?? 'Could not share location.' });
          return;
        }
        const msg = ins as unknown as Message;
        setMessages((prev) => {
          const next = upsertRealtimeMessage(prev, msg);
          setCachedConversationMessages(activeConv.id, next);
          return next;
        });
        scrollToBottom('smooth');
        void supabase.from('conversations').update({ last_message_at: msg.created_at }).eq('id', activeConv.id);

        if (isLive && expiresAt) {
          const watchId = navigator.geolocation.watchPosition(
            async (upd) => {
              if (Date.now() > expiresAt) {
                navigator.geolocation.clearWatch(watchId);
                setLiveLocSharing(null);
                return;
              }
              const uLat = Number(upd.coords.latitude.toFixed(6));
              const uLng = Number(upd.coords.longitude.toFixed(6));
              await supabase
                .from('messages')
                .update({
                  body: `Live location (${uLat}, ${uLng})`,
                  metadata: { lat: uLat, lng: uLng, accuracy: Math.round(upd.coords.accuracy), live: true, expires_at: expiresAt, active: true },
                })
                .eq('id', msg.id);
            },
            () => {},
            { enableHighAccuracy: false, maximumAge: 15000 },
          );
          setLiveLocSharing({ messageId: msg.id, watchId, expiresAt });
          setFeedback({ type: 'success', text: 'Live location sharing active for 15 minutes.' });
        }
      },
      (err) => {
        setFeedback({ type: 'danger', text: `Location permission denied or unavailable: ${err.message}` });
      },
      { timeout: 10000 },
    );
  };

  const stopLiveLocation = async () => {
    if (!liveLocSharing) return;
    navigator.geolocation?.clearWatch(liveLocSharing.watchId);
    const mid = liveLocSharing.messageId;
    setLiveLocSharing(null);
    await supabase
      .from('messages')
      .update({ body: 'Live location ended', metadata: { live: true, active: false } })
      .eq('id', mid);
    setFeedback({ type: 'info', text: 'Live location sharing stopped.' });
  };

  // Rich Attachment: Interactive Poll
  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !user?.id) return;
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || cleanOpts.length < 2) {
      setFeedback({ type: 'danger', text: 'Enter a poll question and at least 2 options.' });
      return;
    }
    const { data: ins, error } = await supabase
      .from('messages')
      .insert({
        conversation_id: activeConv.id,
        sender_id: user.id,
        message_type: 'poll',
        body: pollQuestion.trim(),
        metadata: {
          question: pollQuestion.trim(),
          options: cleanOpts.map((label, idx) => ({ id: `opt_${idx}`, label, voters: [] as string[] })),
        },
      })
      .select('*')
      .single();
    if (error || !ins) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not create poll.' });
      return;
    }
    const msg = ins as unknown as Message;
    setMessages((prev) => {
      const next = upsertRealtimeMessage(prev, msg);
      setCachedConversationMessages(activeConv.id, next);
      return next;
    });
    scrollToBottom('smooth');
    setPollModalOpen(false);
    setPollQuestion('');
    setPollOptions(['', '']);
  };

  const handleVotePoll = async (msg: Message, optionId: string) => {
    if (!user?.id || !msg.metadata) return;
    const opts = ((msg.metadata.options as Array<{ id: string; label: string; voters: string[] }>) ?? []).map((o) => {
      const withoutMe = (o.voters ?? []).filter((id) => id !== user.id);
      return o.id === optionId ? { ...o, voters: [...withoutMe, user.id] } : { ...o, voters: withoutMe };
    });
    const nextMeta = { ...msg.metadata, options: opts };
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, metadata: nextMeta } : m)));
    await supabase.from('messages').update({ metadata: nextMeta }).eq('id', msg.id);
  };

  // Rich Attachment: Share Contact Card
  const handleSendContactCard = async (contact: FriendDirectoryUser) => {
    if (!activeConv || !user?.id) return;
    const { data: ins, error } = await supabase
      .from('messages')
      .insert({
        conversation_id: activeConv.id,
        sender_id: user.id,
        message_type: 'contact',
        body: `${contact.display_name} (@${contact.username})`,
        metadata: {
          user_id: contact.id,
          username: contact.username,
          display_name: contact.display_name,
          zunivo_uid: contact.zunivo_uid,
          avatar_url: contact.avatar_url,
        },
      })
      .select('*')
      .single();
    if (error || !ins) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not share contact.' });
      return;
    }
    const msg = ins as unknown as Message;
    setMessages((prev) => {
      const next = upsertRealtimeMessage(prev, msg);
      setCachedConversationMessages(activeConv.id, next);
      return next;
    });
    scrollToBottom('smooth');
    setContactPickerOpen(false);
    setContactQuery('');
    setContactResults([]);
  };

  // Rich Attachment: Schedule Message (Time Capsule)
  const handleScheduleMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !user?.id || !scheduleBody.trim() || !scheduleAt) return;
    const targetDate = new Date(scheduleAt);
    if (Number.isNaN(targetDate.getTime()) || targetDate.getTime() < Date.now() + 30000) {
      setFeedback({ type: 'danger', text: 'Pick a future date & time at least 1 minute ahead.' });
      return;
    }
    const { error } = await supabase.from('scheduled_messages').insert({
      conversation_id: activeConv.id,
      sender_id: user.id,
      body: scheduleBody.trim(),
      scheduled_for: targetDate.toISOString(),
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setScheduleModalOpen(false);
    setScheduleBody('');
    setScheduleAt('');
    setFeedback({ type: 'success', text: `Time Capsule scheduled for ${targetDate.toLocaleString()}. Manage it anytime in ZUNIVO Hub.` });
  };

  const handleForwardToConversation = async (targetConv: Conversation) => {
    if (!forwardMsg || !user?.id) return;
    setActionBusy(true);
    const plain = getReadableMessageText(forwardMsg);

    let payload: Record<string, unknown> = {
      conversation_id: targetConv.id,
      sender_id: user.id,
      sender_device_id: deviceId,
      message_type: forwardMsg.message_type,
      forwarded_from_id: forwardMsg.id,
      media_url: forwardMsg.media_url,
      media_mime_type: forwardMsg.media_mime_type,
      media_size_bytes: forwardMsg.media_size_bytes,
      media_filename: forwardMsg.media_filename,
    };
    let generatedRawCekB64: string | null = null;

    if (forwardMsg.message_type === 'text' && targetConv.is_e2ee_enabled && e2eeKeys && deviceId) {
      const authorizedDevices = await fetchAuthorizedDevices(targetConv.id, true);
      if (authorizedDevices.length > 0) {
        const enc = await encryptMessageMultiDevice(
          plain,
          targetConv.id,
          deviceId,
          e2eeKeys,
          authorizedDevices,
        );
        generatedRawCekB64 = enc.rawCekB64;
        payload = {
          ...payload,
          is_e2ee: true,
          key_version: 2,
          ephemeral_pub_jwk: e2eeKeys.publicJwk,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          body: null,
          metadata: { e2ee_v2: enc.e2eeV2 },
        };
      } else {
        payload = { ...payload, is_e2ee: false, body: plain };
      }
    } else {
      payload = { ...payload, is_e2ee: false, body: plain };
    }

    const { data: fwdMsg, error } = await supabase.from('messages').insert(payload).select('*').single();
    setActionBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: `Forward failed: ${error.message}` });
      return;
    }
    await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', targetConv.id);
    if (fwdMsg?.id) {
      if (generatedRawCekB64) {
        void rememberMessageCek(user.id, fwdMsg.id, generatedRawCekB64);
      }
      if (fwdMsg.is_e2ee) {
        setDecryptedMap((prev) => {
          const next = { ...prev, [fwdMsg.id]: plain };
          setCachedDecryptedMap(targetConv.id, next);
          return next;
        });
      }
      void dispatchVerifiedNotification({ eventType: 'message', messageId: fwdMsg.id });
    }
    setForwardMsg(null);
    setFeedback({ type: 'success', text: `Message forwarded to ${getConvLabel(targetConv)}.` });
    if (targetConv.id === activeConvId && fwdMsg) {
      setMessages((prev) => upsertRealtimeMessage(prev, fwdMsg as unknown as Message));
      scrollToBottom('smooth');
    }
  };

  // Clean up decrypted blob URLs on unmount to avoid memory leaks on mobile
  useEffect(() => {
    return () => {
      for (const u of Object.values(decryptedMediaUrlsRef.current)) {
        if (u.startsWith('blob:')) {
          try { URL.revokeObjectURL(u); } catch { /* ignore */ }
        }
      }
      decryptedMediaUrlsRef.current = {};
      if (ownDeviceKeySyncTimerRef.current) {
        window.clearTimeout(ownDeviceKeySyncTimerRef.current);
      }
      if (holdRecordTimerRef.current) {
        window.clearTimeout(holdRecordTimerRef.current);
      }
    };
  }, []);

  const resolveDecryptedMediaUrl = useCallback(
    async (msg: Message): Promise<string | null> => {
      if (msg.is_view_once || msg.deleted_for_everyone_at) return null;
      const cached = decryptedMediaUrlsRef.current[msg.id];
      if (cached) return cached;

      const meta = (msg.metadata ?? {}) as { e2ee_media?: E2eeMediaMetadata; storage_path?: string };
      const storagePath = msg.media_storage_path || meta.storage_path || null;

      if (meta.e2ee_media && storagePath) {
        if (!e2eeKeys || !e2eeReady) return null;
        const { data: signed, error: signErr } = await supabase.storage
          .from('chat-media')
          .createSignedUrl(storagePath, 3600);
        if (signErr || !signed?.signedUrl) return null;
        try {
          const resp = await fetch(signed.signedUrl);
          if (!resp.ok) return null;
          const encryptedBuffer = await resp.arrayBuffer();
          const localKeyring = e2eeKeys.historicalKeys?.length
            ? e2eeKeys.historicalKeys
            : [{ deviceId, privateKey: e2eeKeys.privateKey, keyId: e2eeKeys.keyId ?? 'active' }];
          const dec = await decryptMediaBlobMultiDevice({
            encryptedBuffer,
            conversationId: msg.conversation_id,
            myDeviceId: deviceId ?? '',
            myPrivateKey: e2eeKeys.privateKey,
            e2eeMedia: meta.e2ee_media,
            historicalKeys: localKeyring,
          });
          if (!dec.ok) return null;
          const blobUrl = URL.createObjectURL(dec.blob);
          decryptedMediaUrlsRef.current[msg.id] = blobUrl;
          setDecryptedMediaUrls((prev) => ({ ...prev, [msg.id]: blobUrl }));
          return blobUrl;
        } catch {
          return null;
        }
      }

      if (storagePath && !msg.media_url) {
        const { data: signed } = await supabase.storage
          .from('chat-media')
          .createSignedUrl(storagePath, 3600);
        if (signed?.signedUrl) {
          decryptedMediaUrlsRef.current[msg.id] = signed.signedUrl;
          setDecryptedMediaUrls((prev) => ({ ...prev, [msg.id]: signed.signedUrl }));
          return signed.signedUrl;
        }
      }
      return msg.media_url ?? null;
    },
    [deviceId, e2eeKeys, e2eeReady],
  );

  // Lazily decrypt visible non-View-Once E2EE image/video attachments whenever messages or keyring updates
  useEffect(() => {
    if (!e2eeKeys || !e2eeReady || messages.length === 0) return;
    let cancelled = false;
    const targets = messages.filter((m) => {
      if (m.is_view_once || m.deleted_for_everyone_at) return false;
      if (m.message_type !== 'image' && m.message_type !== 'video') return false;
      if (decryptedMediaUrlsRef.current[m.id]) return false;
      const meta = (m.metadata ?? {}) as { e2ee_media?: E2eeMediaMetadata; storage_path?: string };
      return Boolean(meta.e2ee_media && (m.media_storage_path || meta.storage_path));
    });
    if (targets.length === 0) return;

    void (async () => {
      for (const m of targets) {
        if (cancelled) break;
        await resolveDecryptedMediaUrl(m);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [messages, e2eeKeys, e2eeReady, keySyncVersion, resolveDecryptedMediaUrl]);

  const stageFilesForGallery = (files: FileList) => {
    if (!files || files.length === 0) return;
    setAttachMenuOpen(false);
    const created: StagedMediaItem[] = Array.from(files)
      .slice(0, 12)
      .map((file, idx) => {
        const kind: StagedMediaItem['kind'] = file.type.startsWith('image/')
          ? 'image'
          : file.type.startsWith('video/')
            ? 'video'
            : 'document';
        const previewUrl = kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null;
        return {
          id: `media-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind,
          previewUrl,
          caption: '',
          viewOnce: false,
          status: 'ready',
          progress: 0,
        };
      });
    setStagedMedia((prev) => [...prev, ...created]);
    setMediaGalleryOpen(true);
  };

  const closeMediaGallery = () => {
    if (mediaSending) return;
    for (const item of stagedMedia) {
      if (item.previewUrl) {
        try { URL.revokeObjectURL(item.previewUrl); } catch { /* ignore */ }
      }
    }
    setStagedMedia([]);
    setMediaGalleryOpen(false);
  };

  const uploadSingleStagedItem = async (item: StagedMediaItem): Promise<boolean> => {
    if (!activeConv || !user?.id) return false;
    if (uploadCancelRef.current) {
      setStagedMedia((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, status: 'cancelled', progress: 0 } : s)),
      );
      return false;
    }

    setStagedMedia((prev) =>
      prev.map((s) => (s.id === item.id ? { ...s, status: 'uploading', progress: 15, error: undefined } : s)),
    );

    try {
      // 1. Optimize gallery photos client-side without sacrificing visual clarity
      const optimized = item.kind === 'image'
        ? await optimizeImageFile(item.file)
        : { blob: item.file, mimeType: item.file.type || 'application/octet-stream', filename: item.file.name };

      if (uploadCancelRef.current) {
        setStagedMedia((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'cancelled', progress: 0 } : s)),
        );
        return false;
      }

      setStagedMedia((prev) => prev.map((s) => (s.id === item.id ? { ...s, progress: 38 } : s)));

      const useE2ee = Boolean(activeConv.is_e2ee_enabled && e2eeKeys && deviceId);
      let uploadBlob: Blob = optimized.blob;
      let e2eeMedia: E2eeMediaMetadata | null = null;

      if (useE2ee && e2eeKeys && deviceId) {
        const targetDevices = await fetchAuthorizedDevices(activeConv.id, true);
        const enc = await encryptMediaBlobMultiDevice({
          blob: optimized.blob,
          mimeType: optimized.mimeType,
          conversationId: activeConv.id,
          senderDeviceId: deviceId,
          senderKeys: e2eeKeys,
          targetDevices,
        });
        uploadBlob = enc.encryptedBlob;
        e2eeMedia = enc.e2eeMedia;
      }

      if (uploadCancelRef.current) {
        setStagedMedia((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'cancelled', progress: 0 } : s)),
        );
        return false;
      }

      setStagedMedia((prev) => prev.map((s) => (s.id === item.id ? { ...s, progress: 65 } : s)));

      const safeName = optimized.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${user.id}/${activeConv.id}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeName}${useE2ee ? '.enc' : ''}`;
      const { error: upErr } = await supabase.storage.from('chat-media').upload(path, uploadBlob, {
        contentType: useE2ee ? 'application/octet-stream' : optimized.mimeType,
      });
      if (upErr) {
        setStagedMedia((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'failed', progress: 0, error: upErr.message } : s)),
        );
        return false;
      }

      setStagedMedia((prev) => prev.map((s) => (s.id === item.id ? { ...s, progress: 85 } : s)));

      // View Once items NEVER store a direct media_url; normal E2EE items decrypt on-demand via signed URLs
      let directSignedUrl: string | null = null;
      if (!item.viewOnce && !useE2ee) {
        const { data: signed } = await supabase.storage.from('chat-media').createSignedUrl(path, 3600);
        directSignedUrl = signed?.signedUrl ?? null;
      }

      const canViewOnce = item.viewOnce && (item.kind === 'image' || item.kind === 'video');
      const caption = item.caption.trim();
      const metadataPayload: Record<string, unknown> = {
        storage_path: path,
        ...(caption ? { caption } : {}),
        ...(e2eeMedia ? { e2ee_media: e2eeMedia } : {}),
      };

      const { data: mediaMsg, error: insErr } = await supabase
        .from('messages')
        .insert({
          conversation_id: activeConv.id,
          sender_id: user.id,
          message_type: item.kind,
          body: caption || (canViewOnce ? `View Once ${item.kind === 'image' ? 'Photo' : 'Video'}` : optimized.filename),
          is_e2ee: useE2ee,
          is_view_once: canViewOnce,
          media_url: directSignedUrl,
          media_storage_path: path,
          media_mime_type: optimized.mimeType,
          media_size_bytes: optimized.blob.size,
          media_filename: optimized.filename,
          metadata: metadataPayload,
        })
        .select('*')
        .single();

      if (insErr || !mediaMsg) {
        // Clean up orphaned blob if DB insert failed
        void supabase.storage.from('chat-media').remove([path]);
        setStagedMedia((prev) =>
          prev.map((s) =>
            s.id === item.id
              ? { ...s, status: 'failed', progress: 0, error: insErr?.message ?? 'Failed to save message.' }
              : s,
          ),
        );
        return false;
      }

      // Immediately cache decrypted local preview URL for non-View-Once sender display
      if (!canViewOnce && (item.kind === 'image' || item.kind === 'video')) {
        const localUrl = URL.createObjectURL(optimized.blob);
        decryptedMediaUrlsRef.current[mediaMsg.id] = localUrl;
        setDecryptedMediaUrls((prev) => ({ ...prev, [mediaMsg.id]: localUrl }));
      }

      await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', activeConv.id);
      void dispatchVerifiedNotification({ eventType: 'message', messageId: mediaMsg.id });
      setMessages((prev) => {
        const next = upsertRealtimeMessage(prev, mediaMsg as unknown as Message);
        setCachedConversationMessages(activeConv.id, next);
        return next;
      });
      setStagedMedia((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, status: 'sent', progress: 100 } : s)),
      );
      scrollToBottom('smooth');
      return true;
    } catch (err) {
      setStagedMedia((prev) =>
        prev.map((s) =>
          s.id === item.id
            ? { ...s, status: 'failed', progress: 0, error: err instanceof Error ? err.message : 'Upload failed.' }
            : s,
        ),
      );
      return false;
    }
  };

  const handleSendStagedMedia = async () => {
    if (!activeConv || !user?.id || mediaSending) return;
    const toSend = stagedMedia.filter((i) => i.status === 'ready' || i.status === 'failed' || i.status === 'cancelled');
    if (toSend.length === 0) return;
    uploadCancelRef.current = false;
    setMediaSending(true);
    let allOk = true;
    for (const item of toSend) {
      if (uploadCancelRef.current) {
        allOk = false;
        break;
      }
      const ok = await uploadSingleStagedItem(item);
      if (!ok) allOk = false;
    }
    setMediaSending(false);
    if (allOk && !uploadCancelRef.current) {
      for (const item of stagedMedia) {
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl); } catch { /* ignore */ }
        }
      }
      setStagedMedia([]);
      setMediaGalleryOpen(false);
    }
  };

  const handleRetryStagedItem = async (id: string) => {
    const item = stagedMedia.find((s) => s.id === id);
    if (!item || mediaSending) return;
    uploadCancelRef.current = false;
    setMediaSending(true);
    await uploadSingleStagedItem(item);
    setMediaSending(false);
  };

  const handleCancelMediaUpload = () => {
    uploadCancelRef.current = true;
    setFeedback({ type: 'info', text: 'Cancelling remaining uploads...' });
  };

  const handleSendRecordedVoice = async (draft: RecordedVoiceDraft) => {
    if (!activeConv || !user?.id) return;
    setVoiceSending(true);
    try {
      const useE2ee = Boolean(activeConv.is_e2ee_enabled && e2eeKeys && deviceId);
      let uploadBlob: Blob = draft.blob;
      let e2eeMedia: E2eeMediaMetadata | null = null;

      if (useE2ee && e2eeKeys && deviceId) {
        const targetDevices = await fetchAuthorizedDevices(activeConv.id, true);
        const enc = await encryptMediaBlobMultiDevice({
          blob: draft.blob,
          mimeType: draft.mimeType,
          conversationId: activeConv.id,
          senderDeviceId: deviceId,
          senderKeys: e2eeKeys,
          targetDevices,
        });
        uploadBlob = enc.encryptedBlob;
        e2eeMedia = enc.e2eeMedia;
      }

      const ext = draft.mimeType.includes('mp4') ? 'm4a' : draft.mimeType.includes('ogg') ? 'ogg' : 'webm';
      const path = `${user.id}/${activeConv.id}/voice_${Date.now()}.${ext}${useE2ee ? '.enc' : ''}`;
      const { error: upErr } = await supabase.storage.from('chat-media').upload(path, uploadBlob, {
        contentType: useE2ee ? 'application/octet-stream' : draft.mimeType,
      });
      if (upErr) {
        setFeedback({ type: 'danger', text: `Voice upload failed: ${upErr.message}` });
        return;
      }

      let directSignedUrl: string | null = null;
      if (!draft.viewOnce && !useE2ee) {
        const { data: signed } = await supabase.storage.from('chat-media').createSignedUrl(path, 3600);
        directSignedUrl = signed?.signedUrl ?? null;
      }

      const { data: voiceMsg, error: insErr } = await supabase
        .from('messages')
        .insert({
          conversation_id: activeConv.id,
          sender_id: user.id,
          message_type: 'voice',
          body: draft.viewOnce ? 'View Once Voice Message' : 'Voice message',
          is_e2ee: useE2ee,
          is_view_once: draft.viewOnce,
          media_url: directSignedUrl,
          media_storage_path: path,
          media_mime_type: draft.mimeType,
          media_size_bytes: draft.blob.size,
          media_duration_ms: draft.durationMs,
          media_filename: `voice_${Date.now()}.${ext}`,
          metadata: {
            storage_path: path,
            waveform: draft.waveform,
            ...(e2eeMedia ? { e2ee_media: e2eeMedia } : {}),
          },
        })
        .select('*')
        .single();

      if (insErr || !voiceMsg) {
        void supabase.storage.from('chat-media').remove([path]);
        setFeedback({ type: 'danger', text: insErr?.message ?? 'Could not send voice message.' });
        return;
      }

      if (!draft.viewOnce) {
        const localUrl = URL.createObjectURL(draft.blob);
        decryptedMediaUrlsRef.current[voiceMsg.id] = localUrl;
        setDecryptedMediaUrls((prev) => ({ ...prev, [voiceMsg.id]: localUrl }));
      }

      await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', activeConv.id);
      void dispatchVerifiedNotification({ eventType: 'message', messageId: voiceMsg.id });
      setMessages((prev) => {
        const next = upsertRealtimeMessage(prev, voiceMsg as unknown as Message);
        setCachedConversationMessages(activeConv.id, next);
        return next;
      });
      setVoiceRecorderOpen(false);
      scrollToBottom('smooth');
    } finally {
      setVoiceSending(false);
    }
  };

  const handleOpenViewOnce = async (msg: Message): Promise<string | null> => {
    if (!user?.id || viewOnceOpeningId === msg.id) return null;
    if (msg.sender_id === user.id) {
      setFeedback({ type: 'info', text: 'View Once media is sealed after sending and can only be opened once by the recipient.' });
      return null;
    }
    if (msg.view_once_opened_at) {
      setFeedback({ type: 'info', text: 'This View Once item has already been opened and expired.' });
      return null;
    }

    setViewOnceOpeningId(msg.id);
    try {
      const { data, error } = await supabase.rpc('consume_view_once_message', {
        p_message_id: msg.id,
        p_device_id: deviceId ?? null,
      });
      if (error || !data) {
        setFeedback({ type: 'danger', text: error?.message ?? 'Could not open View Once media.' });
        return null;
      }
      const res = data as {
        ok: boolean;
        reason?: string;
        opened_at?: string;
        media_storage_path?: string | null;
        media_mime_type?: string | null;
        media_filename?: string | null;
        e2ee_media?: E2eeMediaMetadata | null;
      };

      if (!res.ok) {
        if (res.reason === 'already_opened' && res.opened_at) {
          setMessages((prev) =>
            prev.map((m) => (m.id === msg.id ? { ...m, view_once_opened_at: res.opened_at ?? new Date().toISOString() } : m)),
          );
          setFeedback({ type: 'info', text: 'This View Once item was already opened.' });
        } else if (res.reason === 'sender_sealed') {
          setFeedback({ type: 'info', text: 'View Once media can only be opened by the recipient.' });
        } else {
          setFeedback({ type: 'danger', text: 'This View Once item is no longer available.' });
        }
        return null;
      }

      const storagePath = res.media_storage_path;
      if (!storagePath) {
        setFeedback({ type: 'danger', text: 'View Once media file is no longer available.' });
        return null;
      }

      // 60-second short-lived signed URL — NEVER a permanent public URL
      const { data: signed, error: signErr } = await supabase.storage
        .from('chat-media')
        .createSignedUrl(storagePath, 60);
      if (signErr || !signed?.signedUrl) {
        setFeedback({ type: 'danger', text: 'Could not authorize ephemeral View Once download.' });
        return null;
      }

      const resp = await fetch(signed.signedUrl);
      if (!resp.ok) {
        setFeedback({ type: 'danger', text: 'View Once media download failed.' });
        return null;
      }
      const rawBuf = await resp.arrayBuffer();

      let blob: Blob;
      if (res.e2ee_media) {
        if (!e2eeKeys || !e2eeReady) {
          setFeedback({ type: 'danger', text: 'Device encryption keys are not ready to decrypt this View Once item.' });
          return null;
        }
        const localKeyring = e2eeKeys.historicalKeys?.length
          ? e2eeKeys.historicalKeys
          : [{ deviceId, privateKey: e2eeKeys.privateKey, keyId: e2eeKeys.keyId ?? 'active' }];
        const dec = await decryptMediaBlobMultiDevice({
          encryptedBuffer: rawBuf,
          conversationId: msg.conversation_id,
          myDeviceId: deviceId ?? '',
          myPrivateKey: e2eeKeys.privateKey,
          e2eeMedia: res.e2ee_media,
          historicalKeys: localKeyring,
        });
        if (!dec.ok) {
          setFeedback({ type: 'danger', text: 'Could not decrypt this View Once item on this device.' });
          return null;
        }
        blob = dec.blob;
      } else {
        blob = new Blob([rawBuf], { type: res.media_mime_type || 'application/octet-stream' });
      }

      const ephemeralUrl = URL.createObjectURL(blob);
      const openedStamp = res.opened_at ?? new Date().toISOString();
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === msg.id ? { ...m, view_once_opened_at: openedStamp, view_once_opened_by: user.id, media_url: null } : m,
        );
        if (activeConvId) setCachedConversationMessages(activeConvId, next);
        return next;
      });

      // Best-effort storage cleanup after download is held strictly in memory
      setTimeout(() => {
        void supabase.storage.from('chat-media').remove([storagePath]);
      }, 2500);

      if (msg.message_type === 'image' || msg.message_type === 'video') {
        const meta = (msg.metadata ?? {}) as { caption?: string };
        setLightboxMedia({
          kind: msg.message_type,
          src: ephemeralUrl,
          filename: res.media_filename || msg.media_filename || 'view-once',
          caption: meta.caption,
          isViewOnce: true,
          isE2ee: Boolean(res.e2ee_media || msg.is_e2ee),
          revokeOnClose: true,
        });
      }
      return ephemeralUrl;
    } finally {
      setViewOnceOpeningId(null);
    }
  };

  const handleDownloadDocument = async (msg: Message) => {
    const url = await resolveDecryptedMediaUrl(msg);
    if (!url) {
      setFeedback({ type: 'danger', text: 'Could not decrypt or download this document on this device.' });
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = msg.media_filename || 'zunivo-document';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleReact = async (msgId: string, emoji: string) => {
    if (!user?.id || !activeConvId) return;
    // Optimistically reflect reaction immediately
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              reactions: [
                ...(m.reactions ?? []).filter((r) => r.user_id !== user.id || r.emoji !== emoji),
                { id: `opt-${Date.now()}`, user_id: user.id, emoji },
              ],
            }
          : m,
      ),
    );
    await supabase.from('message_reactions').upsert({ message_id: msgId, user_id: user.id, emoji });
    void fetchMessagesForConversation(activeConvId, { silent: true });
  };

  const handleStarMessage = async (msgId: string) => {
    if (!user?.id) return;
    if (starredMsgIds.has(msgId)) {
      await supabase.from('starred_messages').delete().eq('user_id', user.id).eq('message_id', msgId);
      setFeedback({ type: 'info', text: 'Removed star from message.' });
    } else {
      await supabase.from('starred_messages').upsert({ user_id: user.id, message_id: msgId });
      setFeedback({ type: 'success', text: 'Message starred.' });
    }
    void loadConversations({ silent: true });
  };

  const handlePinMessage = async (msg: Message) => {
    if (!activeConvId) return;
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, is_pinned: !m.is_pinned } : m)));
    await supabase.from('messages').update({ is_pinned: !msg.is_pinned }).eq('id', msg.id);
  };

  const handleToggleConvPref = async (
    conv: Conversation,
    patch: { p_is_muted?: boolean; p_is_archived?: boolean; p_is_pinned?: boolean },
    successText: string,
    closeIfArchived = false,
  ) => {
    const { error } = await supabase.rpc('update_conversation_preferences', {
      p_conversation_id: conv.id,
      ...patch,
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setFeedback({ type: 'success', text: successText });
    if (closeIfArchived) {
      setActiveConvId(null);
      setShowInfo(false);
    }
    await loadConversations({ silent: true });
  };

  const executePendingConfirm = async () => {
    if (!pendingConfirm) return;
    setActionBusy(true);
    setFeedback(null);

    try {
      if (pendingConfirm.kind === 'delete_for_me') {
        const { error } = await supabase.rpc('delete_message_for_me', { p_message_id: pendingConfirm.msg.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Message deleted for you only.' });
          setMessages((prev) => {
            const next = prev.filter((m) => m.id !== pendingConfirm.msg.id);
            if (activeConvId) setCachedConversationMessages(activeConvId, next);
            return next;
          });
        }
      } else if (pendingConfirm.kind === 'delete_for_everyone') {
        const { data: delRes, error } = await supabase.rpc('delete_message_for_everyone', {
          p_message_id: pendingConfirm.msg.id,
        });
        if (error) {
          setFeedback({ type: 'danger', text: error.message });
        } else {
          const storagePath = (delRes as { media_storage_path?: string | null } | null)?.media_storage_path;
          if (storagePath) {
            void supabase.storage.from('chat-media').remove([storagePath]);
          }
          const deletedAt = new Date().toISOString();
          setMessages((prev) => {
            const next = prev.map((m) =>
              m.id === pendingConfirm.msg.id
                ? {
                    ...m,
                    deleted_for_everyone_at: deletedAt,
                    body: null,
                    ciphertext: null,
                    iv: null,
                    media_url: null,
                    media_storage_path: null,
                    reactions: [],
                  }
                : m,
            );
            if (activeConvId) setCachedConversationMessages(activeConvId, next);
            return next;
          });
          setFeedback({ type: 'success', text: 'Message deleted for everyone in this conversation.' });
          if (activeConvId) void fetchMessagesForConversation(activeConvId, { silent: true });
        }
      } else if (pendingConfirm.kind === 'clear_chat') {
        const { error } = await supabase.rpc('clear_conversation_history', { p_conversation_id: pendingConfirm.conv.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Chat history cleared for your account. Block status is unchanged.' });
          setMessages([]);
          setCachedConversationMessages(pendingConfirm.conv.id, []);
          await loadConversations({ silent: true });
        }
      } else if (pendingConfirm.kind === 'delete_chat') {
        const { error } = await supabase.rpc('delete_conversation_for_me', { p_conversation_id: pendingConfirm.conv.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Conversation deleted from your list. Block status is unchanged.' });
          setCachedConversationMessages(pendingConfirm.conv.id, []);
          setActiveConvId(null);
          setShowInfo(false);
          setMessages([]);
          await loadConversations({ silent: true });
        }
      } else if (pendingConfirm.kind === 'block_peer') {
        const { error } = await supabase.rpc('block_user', { p_target_id: pendingConfirm.peerId, p_reason: 'blocked_from_chat' });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({
            type: 'success',
            text: `Blocked @${pendingConfirm.peerUsername}. New messages & calls are disabled server-side. Existing chat history was not deleted.`,
          });
          setShowInfo(false);
          await loadConversations({ silent: true });
        }
      }
    } finally {
      setActionBusy(false);
      setPendingConfirm(null);
    }
  };

  const handleSearchUsers = async (q: string) => {
    setUserSearch(q);
    if (q.trim().replace(/^@+/, '').length < 2 && !/^ZNV-[A-Z0-9]{6,16}$/i.test(q.trim())) {
      setFoundUsers([]);
      return;
    }
    const { data } = await supabase.rpc('search_users_directory', {
      p_query: q.trim(),
      p_limit: 12,
    });
    setFoundUsers((data ?? []) as FriendDirectoryUser[]);
  };

  const handleSearchContacts = async (q: string) => {
    setContactQuery(q);
    if (q.trim().replace(/^@+/, '').length < 2) {
      setContactResults([]);
      return;
    }
    const { data } = await supabase.rpc('search_users_directory', { p_query: q.trim(), p_limit: 10 });
    setContactResults((data ?? []) as FriendDirectoryUser[]);
  };

  const createConversation = async () => {
    if (!user?.id || selectedMembers.length === 0) return;
    const isGroup = newChatMode === 'group' || selectedMembers.length > 1;

    if (!isGroup) {
      const target = selectedMembers[0];
      const { data, error } = await supabase.rpc('start_direct_conversation', { p_target_id: target.id });
      if (error || !data) {
        setFeedback({ type: 'danger', text: error?.message ?? 'Could not start direct conversation.' });
        return;
      }
      const res = data as { conversation_id: string; existing?: boolean; target_status?: string };
      setNewChatOpen(false);
      setSelectedMembers([]);
      setUserSearch('');
      setFoundUsers([]);
      await loadConversations({ silent: true });
      setActiveConvId(res.conversation_id);
      if (res.target_status === 'request') {
        setFeedback({ type: 'info', text: 'Direct chat opened — delivered to recipient Message Requests per their privacy settings.' });
      }
      return;
    }

    const { data: conv, error } = await supabase
      .from('conversations')
      .insert({
        type: 'group',
        title: groupTitle.trim() || 'New ZUNIVO Group',
        created_by: user.id,
        is_e2ee_enabled: false,
      })
      .select('*')
      .single();

    if (error || !conv) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not create group conversation.' });
      return;
    }

    const rows = [
      { conversation_id: conv.id, user_id: user.id, role: 'owner', status: 'accepted' },
      ...selectedMembers.map((m) => ({ conversation_id: conv.id, user_id: m.id, role: 'member', status: 'accepted' })),
    ];
    const { error: partErr } = await supabase.from('conversation_participants').insert(rows);
    if (partErr) {
      setFeedback({ type: 'danger', text: partErr.message });
      return;
    }

    setNewChatOpen(false);
    setSelectedMembers([]);
    setGroupTitle('');
    await loadConversations({ silent: true });
    setActiveConvId(conv.id);
  };

  const handleEncryptedBackup = async () => {
    if (!user?.id || backupPassphrase.length < 8) {
      setFeedback({ type: 'danger', text: 'Enter an 8+ character backup passphrase for AES-256-GCM encryption.' });
      return;
    }
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), conversationId: activeConvId, messages });
    const enc = await encryptChatBackup(payload, backupPassphrase);
    const blob = new Blob([JSON.stringify(enc, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `zunivo-encrypted-backup-${Date.now()}.json`;
    a.click();
    await supabase.from('chat_backups').insert({
      user_id: user.id,
      storage_path: `local-download-${Date.now()}`,
      encryption_salt: enc.salt,
      encryption_iv: enc.iv,
      message_count: messages.length,
      size_bytes: blob.size,
    });
    setFeedback({ type: 'success', text: 'Encrypted chat backup downloaded (PBKDF2-SHA-256 + AES-256-GCM).' });
    setBackupPassphrase('');
  };

  const getConvLabel = (c: Conversation) => {
    if (c.type === 'group') return c.title || 'Group Chat';
    const other = c.participants?.find((p) => p.user_id !== user?.id)?.profile;
    return other?.display_name || other?.username || 'Direct Chat';
  };

  const filteredConversations = conversations.filter((c) => {
    const me = c.participants?.find((p) => p.user_id === user?.id);
    if (me?.deleted_at) return false;
    if (filterTab === 'unread' && (me?.unread_count ?? 0) <= 0) return false;
    if (filterTab === 'groups' && c.type !== 'group') return false;
    if (filterTab === 'requests' && me?.status !== 'request') return false;
    if (filterTab === 'archived' && !me?.is_archived) return false;
    if (filterTab === 'starred' && !starredConvIds.has(c.id)) return false;
    if (filterTab === 'all' && me?.is_archived) return false;
    if (searchQuery.trim()) {
      const other = c.participants?.find((p) => p.user_id !== user?.id)?.profile;
      const q = searchQuery.toLowerCase();
      return (
        getConvLabel(c).toLowerCase().includes(q) ||
        (other?.username ?? '').toLowerCase().includes(q) ||
        (other?.zunivo_uid ?? '').toLowerCase().includes(q) ||
        (latestPreviewMap[c.id]?.preview ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeWallpaperId = myActiveParticipant?.chat_wallpaper || appearance.chatWallpaper;
  const activeWallpaperStyle = getWallpaperSurfaceStyle(
    activeWallpaperId,
    resolved,
    appearance.chatWallpaperOpacity,
  );

  const messageById = useMemo(() => {
    const map: Record<string, Message> = {};
    for (const m of messages) map[m.id] = m;
    return map;
  }, [messages]);

  if (!user) {
    return (
      <div style={{ padding: 16 }}>
        <PermissionDeniedState
          title="Sign in to access Private Messaging"
          description="ZUNIVO Private Messaging uses per-device WebCrypto ECDH-P256 + AES-256-GCM encryption tied to your authenticated account."
        />
      </div>
    );
  }

  const confirmDialogConfig = (() => {
    if (!pendingConfirm) return null;
    switch (pendingConfirm.kind) {
      case 'delete_for_me':
        return {
          title: 'Delete message for yourself?',
          description: 'This removes the message from your view only. Other participants will still see their copy.',
          confirmLabel: 'Delete for Me',
          danger: true,
        };
      case 'delete_for_everyone':
        return {
          title: 'Delete message for everyone?',
          description: 'This permanently clears the message text, ciphertext, attachments, and reactions for all participants (available within 96 hours / 4 days of sending).',
          confirmLabel: 'Delete for Everyone',
          danger: true,
        };
      case 'clear_chat':
        return {
          title: `Clear chat history with ${getConvLabel(pendingConfirm.conv)}?`,
          description: 'All messages sent up to now will be permanently hidden for your account. Other participants keep their copy, and your block list is unaffected.',
          confirmLabel: 'Clear History',
          danger: true,
        };
      case 'delete_chat':
        return {
          title: `Delete conversation with ${getConvLabel(pendingConfirm.conv)}?`,
          description: 'This clears history and removes the conversation from your chat list. Deleting a conversation does NOT block or unblock the user.',
          confirmLabel: 'Delete Conversation',
          danger: true,
        };
      case 'block_peer':
        return {
          title: `Block @${pendingConfirm.peerUsername}?`,
          description: 'Blocked users cannot send messages, share media, call you, or send friend requests. Blocking does NOT delete your existing chat history.',
          confirmLabel: 'Confirm Block',
          danger: true,
        };
    }
  })();

  return (
    <div className={`z-chat-layout ${showInfo && activeConv ? 'with-info' : ''}`}>
      {/* Conversation List Pane */}
      <section
        className={activeConvId ? 'z-chat-pane-hidden-mobile' : ''}
        style={{
          display: activeConvId ? undefined : 'flex',
          flexDirection: 'column',
          borderRight: '1px solid var(--border-subtle)',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: 12, borderBottom: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Chats</h2>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <Link to="/stories" className="z-btn-icon" title="Status & Stories" aria-label="Status">
                <CircleDot size={17} />
              </Link>
              <Link to="/channels" className="z-btn-icon" title="Broadcast Channels" aria-label="Channels">
                <Megaphone size={17} />
              </Link>
              <button
                type="button"
                className="z-btn-icon"
                onClick={() => setWallpaperOpen(true)}
                title="Chat Wallpapers & Themes"
                aria-label="Chat wallpapers"
              >
                <Palette size={17} />
              </button>
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setNewChatOpen(true)}>
                <MessageSquarePlus size={15} /> New
              </button>
            </div>
          </div>
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="z-input"
              placeholder="Search chats, messages, or @username..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: 32 }}
            />
          </div>
          <div className="z-hscroll" style={{ gap: 6 }}>
            {(['all', 'unread', 'groups', 'requests', 'archived', 'starred'] as FilterTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterTab(t)}
                className={`z-pill ${filterTab === t ? 'info' : ''}`}
                style={{ textTransform: 'capitalize', cursor: 'pointer', flexShrink: 0 }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {loadingConvs && conversations.length === 0 ? (
            <LoadingBlock rows={3} />
          ) : filteredConversations.length === 0 ? (
            <EmptyState
              title={
                filterTab === 'unread'
                  ? 'All caught up!'
                  : filterTab === 'archived'
                    ? 'No archived chats'
                    : filterTab === 'starred'
                      ? 'No starred conversations'
                      : 'No conversations yet'
              }
              description="Start an end-to-end encrypted 1:1 chat or create a group with verified ZUNIVO users."
              action={
                <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setNewChatOpen(true)}>
                  Start Conversation
                </button>
              }
            />
          ) : (
            filteredConversations.map((c) => {
              const label = getConvLabel(c);
              const me = c.participants?.find((p) => p.user_id === user.id);
              const other = c.participants?.find((p) => p.user_id !== user.id)?.profile;
              const isSelected = c.id === activeConvId;
              const latest = latestPreviewMap[c.id];
              const draft = draftsMap[c.id];
              const timeLabel = formatRelativeChatTime(latest?.createdAt || c.last_message_at);

              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveConvId(c.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 10px',
                    borderRadius: 'var(--radius-md)',
                    textAlign: 'left',
                    background: isSelected ? 'rgba(59,130,246,0.14)' : 'transparent',
                    border: isSelected ? '1px solid rgba(59,130,246,0.32)' : '1px solid transparent',
                    width: '100%',
                    minWidth: 0,
                  }}
                >
                  <UserAvatar name={label} src={other?.avatar_url} size={44} online={other?.is_online} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{label}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, fontSize: 10.5, color: (me?.unread_count ?? 0) > 0 ? 'var(--brand-cobalt-bright)' : 'var(--text-muted)' }}>
                        {me?.is_pinned && <Pin size={10} style={{ color: 'var(--brand-cobalt-bright)' }} />}
                        {me?.is_muted && <BellOff size={10} style={{ color: 'var(--text-muted)' }} />}
                        {c.is_e2ee_enabled && <Lock size={10} style={{ color: 'var(--status-success)' }} />}
                        <span>{timeLabel}</span>
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 2 }}>
                      <span
                        className="truncate"
                        style={{
                          fontSize: 'var(--text-xs)',
                          color: draft ? 'var(--status-success)' : 'var(--text-muted)',
                        }}
                      >
                        {draft
                          ? `Draft: ${draft}`
                          : latest?.preview
                            ? `${latest.senderId === user.id ? 'You: ' : ''}${latest.preview}`
                            : c.type === 'group'
                              ? `${c.participants?.length ?? 1} members`
                              : `@${other?.username ?? 'member'}`}
                      </span>
                      {(me?.unread_count ?? 0) > 0 && (
                        <span className="z-unread-badge">{me!.unread_count > 99 ? '99+' : me!.unread_count}</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Active Thread Pane */}
      <section
        className={!activeConvId ? 'z-chat-pane-hidden-mobile' : ''}
        style={{
          display: activeConvId ? 'flex' : undefined,
          flexDirection: 'column',
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {!activeConv ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, ...getWallpaperSurfaceStyle(appearance.chatWallpaper, resolved, appearance.chatWallpaperOpacity) }}>
            <div className="z-card" style={{ background: 'var(--bg-glass)', backdropFilter: 'blur(16px)', maxWidth: 420 }}>
              <EmptyState
                icon={<Lock size={34} />}
                title="Select a conversation"
                description="Direct chats use WebCrypto ECDH P-256 + AES-256-GCM encryption with zero-flicker real-time sync, custom wallpapers, polls, location sharing, and scheduled messages."
                action={
                  <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setWallpaperOpen(true)}>
                    <Palette size={14} /> Customize Chat Wallpapers
                  </button>
                }
              />
            </div>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div
              style={{
                padding: '10px 12px',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                background: 'var(--bg-surface)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={() => { setActiveConvId(null); setShowInfo(false); }}
                  aria-label="Back to chats"
                >
                  <ArrowLeft size={18} />
                </button>
                {(() => {
                  const peer = activeConv.participants?.find((p) => p.user_id !== user.id)?.profile;
                  return <UserAvatar name={getConvLabel(activeConv)} src={peer?.avatar_url} size={36} online={peer?.is_online} />;
                })()}
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                      {getConvLabel(activeConv)}
                    </span>
                    {syncingBg && (
                      <RefreshCw size={11} style={{ color: 'var(--brand-cobalt-bright)', flexShrink: 0, opacity: 0.7 }} aria-label="Syncing" />
                    )}
                  </div>
                  <div className="truncate" style={{ fontSize: '11px', color: typingUsers.length > 0 ? 'var(--status-success)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    {typingUsers.length > 0
                      ? `${typingUsers.join(', ')} typing...`
                      : activeConv.is_e2ee_enabled
                        ? 'End-to-end encrypted'
                        : `${activeConv.participants?.length ?? 1} participants`}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={async () => {
                    if (activeConv.type === 'direct') {
                      const peer = activeConv.participants?.find((p) => p.user_id !== user.id);
                      if (!peer?.profile) return;
                      const res = await startDirectCall(peer.profile, 'voice');
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    } else {
                      const peers = (activeConv.participants ?? [])
                        .filter((p) => p.user_id !== user.id && p.profile)
                        .map((p) => p.profile!);
                      const res = await startGroupCall(peers, 'voice', activeConv.title ?? 'Group Call', activeConv.id);
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    }
                  }}
                  title="Direct Voice Call"
                  aria-label="Direct Voice Call"
                >
                  <Phone size={17} />
                </button>
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={async () => {
                    if (activeConv.type === 'direct') {
                      const peer = activeConv.participants?.find((p) => p.user_id !== user.id);
                      if (!peer?.profile) return;
                      const res = await startDirectCall(peer.profile, 'video');
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    } else {
                      const peers = (activeConv.participants ?? [])
                        .filter((p) => p.user_id !== user.id && p.profile)
                        .map((p) => p.profile!);
                      const res = await startGroupCall(peers, 'video', activeConv.title ?? 'Group Video Call', activeConv.id);
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    }
                  }}
                  title="Direct Video Call"
                  aria-label="Direct Video Call"
                >
                  <Video size={17} />
                </button>
                <button type="button" className="z-btn-icon" onClick={() => setWallpaperOpen(true)} title="Chat Wallpaper" aria-label="Change chat wallpaper">
                  <Palette size={17} />
                </button>
                <button type="button" className="z-btn-icon" onClick={() => setSafetyModalOpen(true)} title="Verify E2EE Safety Number" aria-label="Verify encryption">
                  <KeyRound size={17} />
                </button>
                <button type="button" className="z-btn-icon" onClick={() => setShowInfo((v) => !v)} title="Conversation info & controls" aria-label="Conversation info">
                  <Info size={17} />
                </button>
              </div>
            </div>

            {liveLocSharing && (
              <div className="z-alert info" style={{ margin: '6px 8px 0', padding: '6px 10px', fontSize: 'var(--text-xs)' }}>
                <Navigation size={13} />
                <span style={{ flex: 1 }}>Sharing Live Location in this chat</span>
                <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={stopLiveLocation}>
                  Stop Sharing
                </button>
              </div>
            )}

            {feedback && (
              <div className={`z-alert ${feedback.type}`} style={{ margin: 8, padding: '8px 12px', fontSize: 'var(--text-xs)' }}>
                <span style={{ flex: 1 }}>{feedback.text}</span>
                <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
              </div>
            )}

            {/* Actionable E2EE Device Approval & Previous-Key Recovery Banner */}
            {(() => {
              const unrecoveredCount = messages.filter(
                (m) => m.is_e2ee && !m.deleted_for_everyone_at && isPlaceholderDecryptedText(decryptedMap[m.id]),
              ).length;
              if (!e2eeReady && unrecoveredCount > 0) {
                return (
                  <div className="z-alert info" style={{ margin: '6px 8px 0', padding: '8px 12px', fontSize: 'var(--text-xs)' }}>
                    <KeyRound size={14} />
                    <span style={{ flex: 1 }}>Recovering message encryption keys…</span>
                  </div>
                );
              }
              if (deviceLinkStatus === 'pending_approval') {
                return (
                  <div className="z-alert warning" style={{ margin: '6px 8px 0', padding: '8px 12px', fontSize: 'var(--text-xs)', flexWrap: 'wrap', gap: 8 }}>
                    <KeyRound size={14} />
                    <span style={{ flex: 1, minWidth: 180 }}>
                      <strong>Waiting for approval from your trusted device.</strong> Approve via QR/pairing code on your Primary Device or restore your Encrypted Key Backup to unlock historical messages.
                    </span>
                    <Link to="/settings?tab=devices" className="z-btn z-btn-primary z-btn-sm">
                      Link / Recover Keys
                    </Link>
                  </div>
                );
              }
              if (unrecoveredCount > 0) {
                return (
                  <div className="z-alert info" style={{ margin: '6px 8px 0', padding: '8px 12px', fontSize: 'var(--text-xs)', flexWrap: 'wrap', gap: 8 }}>
                    <KeyRound size={14} />
                    <span style={{ flex: 1, minWidth: 180 }}>
                      {unrecoveredCount} older encrypted {unrecoveredCount === 1 ? 'message needs' : 'messages need'} a previous device key. Sync from your trusted Primary Device or restore your Encrypted Key Backup.
                    </span>
                    <Link to="/settings?tab=devices" className="z-btn z-btn-secondary z-btn-sm">
                      Encryption Recovery
                    </Link>
                  </div>
                );
              }
              return null;
            })()}

            {/* In-chat Search */}
            <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-surface)' }}>
              <Search size={14} style={{ color: 'var(--text-muted)' }} />
              <input
                type="search"
                value={msgSearch}
                onChange={(e) => setMsgSearch(e.target.value)}
                placeholder="Search in conversation..."
                style={{ flex: 1, background: 'transparent', border: 'none', fontSize: 'var(--text-xs)' }}
              />
              {msgSearch && (
                <button type="button" onClick={() => setMsgSearch('')} aria-label="Clear search" style={{ color: 'var(--text-muted)' }}>
                  <X size={13} />
                </button>
              )}
            </div>

            {/* Zero-Flicker Messages Scroll View with Custom Wallpaper + Dim Scrim */}
            <div
              ref={scrollContainerRef}
              onScroll={handleMessagesScroll}
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                backgroundColor: 'var(--bg-canvas)',
                position: 'relative',
                ...activeWallpaperStyle,
                boxShadow: appearance.chatBgDim > 0 ? `inset 0 0 0 2000px rgba(4, 7, 15, ${appearance.chatBgDim * 0.65})` : undefined,
              }}
            >
              {initialLoadingMsgs && messages.length === 0 ? (
                <LoadingBlock rows={2} />
              ) : messages.length === 0 ? (
                <div className="z-card" style={{ margin: 'auto', background: 'var(--bg-glass)', backdropFilter: 'blur(14px)', maxWidth: 380 }}>
                  <EmptyState
                    icon={<Lock size={28} />}
                    title="Conversation ready"
                    description="Send your first encrypted text, voice note, photo, poll, contact, location, or scheduled message."
                  />
                </div>
              ) : (
                messages
                  .filter((m) => {
                    if (!msgSearch.trim()) return true;
                    return getReadableMessageText(m).toLowerCase().includes(msgSearch.toLowerCase());
                  })
                  .map((m) => {
                    const isMine = m.sender_id === user.id;
                    const text = getReadableMessageText(m);
                    const repliedMsg = m.reply_to_id ? messageById[m.reply_to_id] : null;
                    const isReadByPeer = Boolean(m.receipts?.some((r) => r.user_id !== user.id && r.read_at));
                    const isOptimistic = m._optimisticStatus === 'sending' || m._optimisticStatus === 'failed';
                    const canDeleteForEveryone = !isOptimistic && canDeleteMessageForEveryone(m, user.id);
                    const meta = (m.metadata ?? {}) as Record<string, unknown>;
                    const mediaSrc = !m.is_view_once ? (decryptedMediaUrls[m.id] || m.media_url || null) : null;
                    const captionText = typeof meta.caption === 'string' && meta.caption.trim().length > 0 ? meta.caption.trim() : null;
                    const emojiOnly = !m.deleted_for_everyone_at && m.message_type === 'text' && isEmojiOnlyMessage(text);
                    const showTextBody =
                      Boolean(m.deleted_for_everyone_at) ||
                      (m.message_type !== 'poll' &&
                        m.message_type !== 'contact' &&
                        m.message_type !== 'voice' &&
                        m.message_type !== 'document' &&
                        ((m.message_type !== 'image' && m.message_type !== 'video') || Boolean(captionText)));

                    return (
                      <div
                        key={getStableMessageKey(m)}
                        style={{
                          alignSelf: isMine ? 'flex-end' : 'flex-start',
                          maxWidth: 'min(84%, 520px)',
                          minWidth: 0,
                          position: 'relative',
                        }}
                      >
                        <div
                          style={{
                            padding: '10px 13px',
                            borderRadius: getBubbleRadius(appearance.bubbleStyle, isMine),
                            background: isMine ? 'var(--bubble-own)' : 'var(--bubble-peer)',
                            color: isMine ? 'var(--bubble-own-text)' : 'var(--bubble-peer-text)',
                            border: m._optimisticStatus === 'failed'
                              ? '1px solid var(--status-danger)'
                              : m.is_pinned
                                ? '1px solid var(--status-warning)'
                                : '1px solid var(--border-subtle)',
                            backdropFilter: appearance.bubbleStyle === 'glass' ? 'blur(14px)' : undefined,
                            boxShadow: 'var(--shadow-sm)',
                            opacity: m._optimisticStatus === 'sending' ? 0.85 : 1,
                          }}
                        >
                          {m.is_pinned && (
                            <div style={{ fontSize: 10, opacity: 0.85, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                              <Pin size={10} /> Pinned
                            </div>
                          )}
                          {m.forwarded_from_id && !m.deleted_for_everyone_at && (
                            <div style={{ fontSize: 10, opacity: 0.78, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4, fontStyle: 'italic' }}>
                              <Forward size={10} /> Forwarded
                            </div>
                          )}
                          {repliedMsg && !m.deleted_for_everyone_at && (
                            <div
                              style={{
                                padding: '5px 8px',
                                marginBottom: 6,
                                borderRadius: 8,
                                borderLeft: '3px solid var(--brand-cobalt-bright)',
                                background: 'rgba(0,0,0,0.16)',
                                fontSize: 11,
                                opacity: 0.9,
                              }}
                              className="truncate"
                            >
                              {getReadableMessageText(repliedMsg)}
                            </div>
                          )}

                          {/* View Once Photo / Video Card */}
                          {!m.deleted_for_everyone_at &&
                            m.is_view_once &&
                            (m.message_type === 'image' || m.message_type === 'video') && (
                              <button
                                type="button"
                                disabled={viewOnceOpeningId === m.id || Boolean(m.view_once_opened_at)}
                                onClick={() => void handleOpenViewOnce(m)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 8,
                                  width: '100%',
                                  padding: '8px 11px',
                                  marginBottom: captionText ? 6 : 2,
                                  borderRadius: 10,
                                  background: m.view_once_opened_at ? 'rgba(0,0,0,0.16)' : 'rgba(139, 92, 246, 0.22)',
                                  border: m.view_once_opened_at
                                    ? '1px dashed rgba(255,255,255,0.22)'
                                    : '1px solid rgba(167, 139, 250, 0.55)',
                                  color: 'inherit',
                                  fontSize: 'var(--text-xs)',
                                  fontWeight: 700,
                                  cursor: m.view_once_opened_at ? 'default' : 'pointer',
                                  opacity: m.view_once_opened_at ? 0.72 : 1,
                                }}
                              >
                                <Eye size={15} />
                                <span style={{ flex: 1, textAlign: 'left' }}>
                                  {viewOnceOpeningId === m.id
                                    ? 'Decrypting View Once...'
                                    : m.view_once_opened_at
                                      ? `Opened • View Once ${m.message_type === 'image' ? 'Photo' : 'Video'}`
                                      : isMine
                                        ? `View Once ${m.message_type === 'image' ? 'Photo' : 'Video'} (Sealed)`
                                        : `Tap to open View Once ${m.message_type === 'image' ? 'Photo' : 'Video'}`}
                                </span>
                                <span style={{ fontSize: 10, opacity: 0.85 }}>①</span>
                              </button>
                            )}

                          {/* Normal E2EE / Standard Image */}
                          {!m.deleted_for_everyone_at && !m.is_view_once && m.message_type === 'image' && (
                            mediaSrc ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxMedia({
                                    kind: 'image',
                                    src: mediaSrc,
                                    filename: m.media_filename ?? 'zunivo-photo.jpg',
                                    caption: captionText ?? undefined,
                                    isViewOnce: false,
                                    isE2ee: Boolean(m.is_e2ee),
                                  })
                                }
                                style={{ padding: 0, border: 'none', background: 'transparent', display: 'block', marginBottom: captionText ? 6 : 2, cursor: 'zoom-in', maxWidth: '100%' }}
                                aria-label="View full-screen image"
                              >
                                <img
                                  src={mediaSrc}
                                  alt={m.media_filename ?? 'Shared photo'}
                                  style={{ borderRadius: 10, maxHeight: 280, maxWidth: '100%', objectFit: 'cover', display: 'block' }}
                                />
                              </button>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 10, background: 'rgba(0,0,0,0.18)', fontSize: 'var(--text-xs)', marginBottom: 4 }}>
                                <Lock size={13} /> Decrypting encrypted photo...
                              </div>
                            )
                          )}

                          {/* Normal E2EE / Standard Video */}
                          {!m.deleted_for_everyone_at && !m.is_view_once && m.message_type === 'video' && (
                            mediaSrc ? (
                              <div style={{ position: 'relative', marginBottom: captionText ? 6 : 2 }}>
                                <video
                                  src={mediaSrc}
                                  controls
                                  playsInline
                                  style={{ borderRadius: 10, maxHeight: 280, width: '100%', display: 'block' }}
                                />
                                <button
                                  type="button"
                                  className="z-btn z-btn-secondary z-btn-sm"
                                  onClick={() =>
                                    setLightboxMedia({
                                      kind: 'video',
                                      src: mediaSrc,
                                      filename: m.media_filename ?? 'zunivo-video.mp4',
                                      caption: captionText ?? undefined,
                                      isViewOnce: false,
                                      isE2ee: Boolean(m.is_e2ee),
                                    })
                                  }
                                  style={{ marginTop: 4, fontSize: 10.5, padding: '2px 8px' }}
                                >
                                  Full Screen &amp; Save
                                </button>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 10, background: 'rgba(0,0,0,0.18)', fontSize: 'var(--text-xs)', marginBottom: 4 }}>
                                <Lock size={13} /> Decrypting encrypted video...
                              </div>
                            )
                          )}

                          {/* Premium Voice Message Player (Normal & View Once, Waveform, 1x/1.5x/2x) */}
                          {!m.deleted_for_everyone_at && m.message_type === 'voice' && (
                            <div style={{ marginBottom: 4 }}>
                              <VoiceMessagePlayer
                                src={mediaSrc}
                                durationMs={m.media_duration_ms}
                                waveform={Array.isArray(meta.waveform) ? (meta.waveform as number[]) : null}
                                isMine={isMine}
                                isE2ee={Boolean(m.is_e2ee)}
                                isViewOnce={Boolean(m.is_view_once)}
                                viewOnceOpenedAt={m.view_once_opened_at}
                                loading={viewOnceOpeningId === m.id}
                                onRequestPlayUrl={
                                  m.is_view_once ? () => handleOpenViewOnce(m) : () => resolveDecryptedMediaUrl(m)
                                }
                              />
                            </div>
                          )}

                          {/* Encrypted / Standard Document Attachment */}
                          {!m.deleted_for_everyone_at && m.message_type === 'document' && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadDocument(m)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '7px 10px',
                                borderRadius: 10,
                                background: 'rgba(0,0,0,0.18)',
                                color: 'inherit',
                                textDecoration: 'none',
                                marginBottom: 4,
                                fontSize: 'var(--text-xs)',
                                fontWeight: 600,
                                maxWidth: '100%',
                              }}
                            >
                              <FileText size={16} />
                              <span className="truncate" style={{ flex: 1, textAlign: 'left' }}>
                                {m.media_filename ?? 'Document'}
                              </span>
                              <Download size={14} />
                            </button>
                          )}

                          {!m.deleted_for_everyone_at && m.message_type === 'contact' && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 10, background: 'rgba(0,0,0,0.18)', marginBottom: 4 }}>
                              <Contact size={18} />
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>{String(meta.display_name || m.body)}</div>
                                <div style={{ fontSize: 11, opacity: 0.85 }}>@{String(meta.username || '')} {meta.zunivo_uid ? `• ${String(meta.zunivo_uid)}` : ''}</div>
                              </div>
                              {Boolean(meta.username) && (
                                <Link to={`/u/${encodeURIComponent(String(meta.username))}`} className="z-btn z-btn-secondary z-btn-sm">
                                  View
                                </Link>
                              )}
                            </div>
                          )}

                          {!m.deleted_for_everyone_at && (m.message_type === 'location' || m.message_type === 'live_location') && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', borderRadius: 10, background: 'rgba(0,0,0,0.18)', marginBottom: 4 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 'var(--text-xs)' }}>
                                {m.message_type === 'live_location' ? <Navigation size={14} /> : <MapPin size={14} />}
                                {m.message_type === 'live_location' ? (meta.active ? 'Live Location (Active)' : 'Live Location (Ended)') : 'Shared Location'}
                              </div>
                              {typeof meta.lat === 'number' && typeof meta.lng === 'number' && (
                                <a
                                  href={`https://maps.google.com/?q=${meta.lat},${meta.lng}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ fontSize: 11.5, textDecoration: 'underline' }}
                                >
                                  Open in Maps ({meta.lat}, {meta.lng})
                                </a>
                              )}
                            </div>
                          )}

                          {!m.deleted_for_everyone_at && m.message_type === 'poll' && Array.isArray(meta.options) && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 4 }}>
                              <div style={{ fontWeight: 700, fontSize: 'var(--text-xs)', display: 'flex', alignItems: 'center', gap: 5 }}>
                                <BarChart2 size={14} /> {String(meta.question || m.body)}
                              </div>
                              {(meta.options as Array<{ id: string; label: string; voters: string[] }>).map((opt) => {
                                const voted = (opt.voters ?? []).includes(user.id);
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => void handleVotePoll(m, opt.id)}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      padding: '6px 9px',
                                      borderRadius: 8,
                                      background: voted ? 'rgba(56,189,248,0.28)' : 'rgba(0,0,0,0.2)',
                                      border: voted ? '1px solid #38bdf8' : '1px solid rgba(255,255,255,0.14)',
                                      fontSize: 'var(--text-xs)',
                                      textAlign: 'left',
                                      color: 'inherit',
                                    }}
                                  >
                                    <span>{opt.label}</span>
                                    <span style={{ fontWeight: 700 }}>{(opt.voters ?? []).length}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {showTextBody && (
                            <div
                              className="break-words"
                              style={{
                                fontSize: emojiOnly ? '2.1rem' : 'var(--text-sm)',
                                lineHeight: emojiOnly ? 1.28 : 1.45,
                                letterSpacing: emojiOnly ? '0.04em' : undefined,
                                whiteSpace: 'pre-wrap',
                                fontStyle: m.deleted_for_everyone_at ? 'italic' : 'normal',
                                opacity: m.deleted_for_everyone_at ? 0.78 : 1,
                              }}
                            >
                              {m.deleted_for_everyone_at ? text : (captionText ?? text)}
                            </div>
                          )}

                          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 5, marginTop: 4, fontSize: 10.5, opacity: 0.85 }}>
                            {starredMsgIds.has(m.id) && <Star size={10} style={{ color: 'var(--status-warning)' }} />}
                            {m.is_e2ee && <Lock size={10} />}
                            {m.is_edited && <span>edited</span>}
                            <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            {isMine && (
                              m._optimisticStatus === 'sending' ? (
                                <Clock size={11} aria-label="Sending" />
                              ) : m._optimisticStatus === 'failed' ? (
                                <button
                                  type="button"
                                  onClick={() => void sendTextMessageInternal(text, activeConv, { replyToId: m.reply_to_id, retryClientKey: m._clientKey })}
                                  style={{ color: '#fecaca', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                >
                                  <RotateCcw size={11} /> Retry
                                </button>
                              ) : isReadByPeer ? (
                                <CheckCheck size={13} style={{ color: '#38bdf8' }} aria-label="Read" />
                              ) : (
                                <Check size={12} aria-label="Sent" />
                              )
                            )}
                          </div>
                        </div>

                        {/* Reactions */}
                        {m.reactions && m.reactions.length > 0 && (
                          <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                            {m.reactions.map((r) => (
                              <span key={r.id} className="z-pill" style={{ padding: '2px 7px', fontSize: 11 }}>{r.emoji}</span>
                            ))}
                          </div>
                        )}

                        {/* Message Actions Bar */}
                        {!isOptimistic && (
                          <div style={{ display: 'flex', gap: 3, marginTop: 3, flexWrap: 'wrap', opacity: 0.9, alignItems: 'center' }}>
                            {!m.deleted_for_everyone_at && (
                              <>
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => setReplyTo(m)} title="Reply"><Reply size={12} /></button>
                                {!m.is_view_once && (
                                  <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => setForwardMsg(m)} title="Forward message"><Forward size={12} /></button>
                                )}
                                {QUICK_REACTIONS.slice(0, 4).map((em) => (
                                  <button key={em} type="button" className="z-btn-ghost" style={{ fontSize: 12, padding: '1px 4px' }} onClick={() => handleReact(m.id, em)} title={`React ${em}`}>{em}</button>
                                ))}
                                <button
                                  type="button"
                                  className="z-btn-ghost"
                                  style={{ fontSize: 11, padding: '2px 5px' }}
                                  onClick={() => setReactPickerMsgId((cur) => (cur === m.id ? null : m.id))}
                                  title="More emoji reactions"
                                  aria-label="More emoji reactions"
                                >
                                  <Smile size={12} />
                                </button>
                                {!m.is_view_once && (
                                  <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => { navigator.clipboard?.writeText(text); setFeedback({ type: 'info', text: 'Copied to clipboard.' }); }} title="Copy"><Copy size={12} /></button>
                                )}
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handlePinMessage(m)} title={m.is_pinned ? 'Unpin' : 'Pin'}><Pin size={12} /></button>
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleStarMessage(m.id)} title={starredMsgIds.has(m.id) ? 'Unstar' : 'Star'}><Star size={12} /></button>
                                {isMine && !m.is_e2ee && m.message_type === 'text' && (
                                  <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => { setEditingMsg(m); setComposerText(text); }} title="Edit"><Edit3 size={12} /></button>
                                )}
                                {canDeleteForEveryone && (
                                  <button
                                    type="button"
                                    className="z-btn-ghost"
                                    style={{ fontSize: 11, padding: '2px 5px', color: 'var(--status-danger)' }}
                                    onClick={() => setPendingConfirm({ kind: 'delete_for_everyone', msg: m })}
                                    title="Delete for everyone (within 4 days)"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </>
                            )}
                            <button
                              type="button"
                              className="z-btn-ghost"
                              style={{ fontSize: 11, padding: '2px 5px' }}
                              onClick={() => setPendingConfirm({ kind: 'delete_for_me', msg: m })}
                              title="Delete for me"
                            >
                              <EyeOff size={12} />
                            </button>
                          </div>
                        )}

                        {reactPickerMsgId === m.id && (
                          <div style={{ marginTop: 6 }}>
                            <EmojiPickerPopover
                              title="React to Message"
                              onSelect={(em) => {
                                setReactPickerMsgId(null);
                                void handleReact(m.id, em);
                              }}
                              onClose={() => setReactPickerMsgId(null)}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* WhatsApp-Style Floating "New Messages" Scroll Pill */}
            {unseenCount > 0 && (
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                onClick={() => scrollToBottom('smooth')}
                style={{
                  position: 'absolute',
                  right: 16,
                  bottom: 76,
                  borderRadius: 999,
                  boxShadow: 'var(--shadow-lg)',
                  zIndex: 12,
                }}
              >
                <ArrowDown size={14} /> {unseenCount} New {unseenCount === 1 ? 'Message' : 'Messages'}
              </button>
            )}

            {/* Polished Attachment Menu Popover */}
            {attachMenuOpen && (
              <div
                style={{
                  padding: '10px 12px',
                  background: 'var(--bg-elevated)',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))',
                  gap: 8,
                }}
              >
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => galleryInputRef.current?.click()}>
                  <ImageIcon size={14} /> Gallery Photos/Videos
                </button>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => fileInputRef.current?.click()}>
                  <Paperclip size={14} /> Document / File
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => { setAttachMenuOpen(false); setContactPickerOpen(true); }}
                >
                  <Contact size={14} /> Contact
                </button>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleShareLocation(false)}>
                  <MapPin size={14} /> Location
                </button>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleShareLocation(true)}>
                  <Navigation size={14} /> Live Location
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => { setAttachMenuOpen(false); setPollModalOpen(true); }}
                >
                  <BarChart2 size={14} /> Poll
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => { setAttachMenuOpen(false); setScheduleBody(composerText); setScheduleModalOpen(true); }}
                >
                  <Clock size={14} /> Schedule
                </button>
              </div>
            )}

            {/* Reply / Edit indicator */}
            {(replyTo || editingMsg) && (
              <div style={{ padding: '6px 12px', background: 'var(--bg-elevated)', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)' }}>
                <span className="truncate">
                  {editingMsg ? 'Editing message' : `Replying to: ${getReadableMessageText(replyTo!)}`}
                </span>
                <button type="button" onClick={() => { setReplyTo(null); setEditingMsg(null); }} aria-label="Cancel"><X size={14} /></button>
              </div>
            )}

            {/* Composer Emoji Popover */}
            {composerEmojiOpen && (
              <div style={{ padding: '6px 10px', background: 'var(--bg-surface)', borderTop: '1px solid var(--border-subtle)' }}>
                <EmojiPickerPopover
                  title="Insert Emoji"
                  onSelect={(em) => {
                    const live = extractSendableMessageText(composerText, composerInputRef.current?.value);
                    const nextVal = `${live}${em}`;
                    handleComposerChange(nextVal);
                  }}
                  onClose={() => setComposerEmojiOpen(false)}
                />
              </div>
            )}

            {/* Hidden File & Gallery Inputs */}
            <input
              ref={galleryInputRef}
              type="file"
              multiple
              hidden
              accept="image/*,video/*"
              onChange={(e) => {
                if (e.target.files?.length) stageFilesForGallery(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              accept="image/*,video/*,.pdf,.doc,.docx,.txt,.zip"
              onChange={(e) => {
                if (e.target.files?.length) stageFilesForGallery(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Voice Recorder Bar OR Emoji-Safe Keyboard-Aware Composer */}
            {voiceRecorderOpen ? (
              <VoiceRecorderBar
                sending={voiceSending}
                onSendVoice={handleSendRecordedVoice}
                onError={(msg) => setFeedback({ type: 'danger', text: msg })}
                onClose={() => setVoiceRecorderOpen(false)}
              />
            ) : (
              <form
                onSubmit={handleSendMessage}
                style={{
                  padding: '8px 10px',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: 6,
                  background: 'var(--bg-surface)',
                }}
              >
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={() => { setAttachMenuOpen((v) => !v); setComposerEmojiOpen(false); }}
                  title="Attachments: Gallery Photos/Videos, View Once, Doc, Contact, Location, Poll, Schedule"
                  aria-label="Open attachment menu"
                  style={{ color: attachMenuOpen ? 'var(--brand-cobalt-bright)' : undefined }}
                >
                  <Plus size={19} />
                </button>
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={() => { setComposerEmojiOpen((v) => !v); setAttachMenuOpen(false); }}
                  title="Insert emoji"
                  aria-label="Open emoji picker"
                  style={{ color: composerEmojiOpen ? 'var(--brand-cobalt-bright)' : undefined }}
                >
                  <Smile size={18} />
                </button>
                <textarea
                  ref={composerInputRef}
                  rows={1}
                  className="z-input"
                  placeholder="Write a message or emoji..."
                  value={composerText}
                  enterKeyHint="send"
                  onFocus={() => {
                    if (isNearBottomRef.current) {
                      setTimeout(() => scrollToBottom('smooth'), 160);
                    }
                  }}
                  onChange={(e) => handleComposerChange(e.target.value)}
                  onInput={(e) => {
                    const val = (e.currentTarget as HTMLTextAreaElement).value;
                    if (val !== composerText) handleComposerChange(val);
                  }}
                  onCompositionEnd={(e) => {
                    const val = (e.currentTarget as HTMLTextAreaElement).value;
                    if (val !== composerText) handleComposerChange(val);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      const candidate = extractSendableMessageText(composerText, e.currentTarget.value);
                      if (hasSendableMessageContent(candidate)) {
                        e.preventDefault();
                        void handleSendMessage();
                      }
                    }
                  }}
                  style={{
                    flex: 1,
                    resize: 'none',
                    minHeight: 40,
                    maxHeight: 112,
                    lineHeight: 1.4,
                    paddingTop: 9,
                    paddingBottom: 9,
                    overflowY: 'auto',
                  }}
                />
                {hasSendableMessageContent(extractSendableMessageText(composerText, composerInputRef.current?.value)) ? (
                  <button
                    type="submit"
                    className="z-btn z-btn-primary"
                    onMouseDown={(e) => e.preventDefault()}
                    style={{ paddingInline: 14, minHeight: 40 }}
                    aria-label="Send message"
                  >
                    <Send size={16} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="z-btn-icon"
                    title="Tap or hold to record voice message"
                    aria-label="Record voice message"
                    onPointerDown={() => {
                      holdStartedRef.current = false;
                      if (holdRecordTimerRef.current) window.clearTimeout(holdRecordTimerRef.current);
                      holdRecordTimerRef.current = window.setTimeout(() => {
                        holdStartedRef.current = true;
                        setAttachMenuOpen(false);
                        setComposerEmojiOpen(false);
                        setVoiceRecorderOpen(true);
                      }, 220);
                    }}
                    onPointerUp={() => {
                      if (holdRecordTimerRef.current) {
                        window.clearTimeout(holdRecordTimerRef.current);
                        holdRecordTimerRef.current = null;
                      }
                    }}
                    onPointerCancel={() => {
                      if (holdRecordTimerRef.current) {
                        window.clearTimeout(holdRecordTimerRef.current);
                        holdRecordTimerRef.current = null;
                      }
                    }}
                    onClick={() => {
                      if (holdStartedRef.current) {
                        holdStartedRef.current = false;
                        return;
                      }
                      setAttachMenuOpen(false);
                      setComposerEmojiOpen(false);
                      setVoiceRecorderOpen(true);
                    }}
                    style={{ minHeight: 40, minWidth: 40 }}
                  >
                    <Mic size={19} />
                  </button>
                )}
              </form>
            )}
          </>
        )}
      </section>

      {/* Responsive Info & Thread Management Drawer */}
      {showInfo && activeConv && (
        <aside className="z-chat-info-drawer" aria-label="Chat Info and Management">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 800 }}>Chat Info &amp; Controls</h3>
            <button type="button" className="z-btn-icon" onClick={() => setShowInfo(false)} aria-label="Close panel"><X size={16} /></button>
          </div>

          {/* Peer Summary */}
          {activeConv.type === 'direct' && (() => {
            const peer = activeConv.participants?.find((p) => p.user_id !== user.id);
            if (!peer) return null;
            return (
              <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <UserAvatar name={peer.profile?.display_name ?? 'User'} src={peer.profile?.avatar_url} size={44} online={peer.profile?.is_online} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{peer.profile?.display_name ?? 'Contact'}</div>
                    <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>@{peer.profile?.username ?? 'member'}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {peer.profile?.username && (
                    <Link to={`/u/${encodeURIComponent(peer.profile.username)}`} className="z-btn z-btn-secondary z-btn-sm">
                      <User size={13} /> Profile
                    </Link>
                  )}
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={async () => {
                      if (!peer.profile) return;
                      const res = await startDirectCall(peer.profile, 'voice');
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    }}
                  >
                    <Phone size={13} /> Voice
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-primary z-btn-sm"
                    onClick={async () => {
                      if (!peer.profile) return;
                      const res = await startDirectCall(peer.profile, 'video');
                      if (!res.ok && res.error) setFeedback({ type: 'danger', text: res.error });
                    }}
                  >
                    <Video size={13} /> Video
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Group Administration Panel */}
          {activeConv.type === 'group' && (
            <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
              <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Users size={14} style={{ color: 'var(--brand-cobalt-bright)' }} /> Group Members ({activeConv.participants?.length ?? 0})
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
                {(activeConv.participants ?? []).map((p) => {
                  const canAdmin = myActiveParticipant?.role === 'owner' || myActiveParticipant?.role === 'admin';
                  return (
                    <div key={p.user_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <UserAvatar name={p.profile?.display_name ?? 'Member'} src={p.profile?.avatar_url} size={24} />
                        <span className="truncate">{p.profile?.display_name ?? 'Member'}</span>
                        <span className="z-pill" style={{ fontSize: 9.5, padding: '1px 5px', textTransform: 'capitalize' }}>{p.role}</span>
                      </div>
                      {canAdmin && p.user_id !== user.id && p.role !== 'owner' && (
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          style={{ padding: '2px 6px', fontSize: 10 }}
                          onClick={async () => {
                            const nextRole = p.role === 'admin' ? 'member' : 'admin';
                            await supabase
                              .from('conversation_participants')
                              .update({ role: nextRole })
                              .eq('conversation_id', activeConv.id)
                              .eq('user_id', p.user_id);
                            setFeedback({ type: 'success', text: `Updated ${p.profile?.display_name ?? 'member'} to ${nextRole}.` });
                            void loadConversations({ silent: true });
                          }}
                        >
                          {p.role === 'admin' ? 'Demote' : 'Make Admin'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Shared Media Gallery */}
          {(() => {
            const mediaMsgs = messages.filter((m) => !m.deleted_for_everyone_at && m.media_url);
            return (
              <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
                <button
                  type="button"
                  onClick={() => setMediaGalleryOpen((v) => !v)}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 700, width: '100%' }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ImageIcon size={14} style={{ color: 'var(--brand-cobalt-bright)' }} /> Media &amp; Docs Gallery ({mediaMsgs.length})
                  </span>
                  <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{mediaGalleryOpen ? 'Hide' : 'View'}</span>
                </button>
                {mediaGalleryOpen && (
                  mediaMsgs.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>No shared photos, videos, audio, or documents in this chat yet.</div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                      {mediaMsgs.slice(-12).map((mm) =>
                        mm.message_type === 'image' ? (
                          <a key={mm.id} href={mm.media_url!} target="_blank" rel="noreferrer">
                            <img src={mm.media_url!} alt={mm.media_filename ?? 'Photo'} style={{ width: '100%', height: 64, objectFit: 'cover', borderRadius: 8 }} />
                          </a>
                        ) : (
                          <a
                            key={mm.id}
                            href={mm.media_url!}
                            target="_blank"
                            rel="noreferrer"
                            className="z-card"
                            style={{ padding: 6, height: 64, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, fontSize: 10 }}
                          >
                            <FileText size={16} />
                            <span className="truncate" style={{ maxWidth: '100%' }}>{mm.media_filename || mm.message_type}</span>
                          </a>
                        ),
                      )}
                    </div>
                  )
                )}
              </div>
            );
          })()}

          {/* Chat Appearance */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
            <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Palette size={14} style={{ color: 'var(--brand-cobalt-bright)' }} /> Chat Wallpaper
            </div>
            <div style={{ color: 'var(--text-secondary)' }}>
              Active: <strong>{resolveWallpaperPreset(activeWallpaperId)?.name ?? 'Custom Wallpaper'}</strong>
              {myActiveParticipant?.chat_wallpaper ? ' (Custom for this chat)' : ' (Global default)'}
            </div>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setWallpaperOpen(true)}>
              Change Wallpaper &amp; Bubbles
            </button>
          </div>

          {/* Complete Conversation Management */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
            <div style={{ fontWeight: 700 }}>Conversation Controls</div>
            {activeConv.invite_code && <div><strong>Invite Code:</strong> <span className="font-mono">{activeConv.invite_code}</span></div>}
            <div><strong>Disappearing:</strong> {activeConv.disappearing_ttl_seconds ? `${activeConv.disappearing_ttl_seconds / 3600}h` : 'Off'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() =>
                  handleToggleConvPref(
                    activeConv,
                    { p_is_pinned: !myActiveParticipant?.is_pinned },
                    myActiveParticipant?.is_pinned ? 'Conversation unpinned.' : 'Conversation pinned to top.',
                  )
                }
              >
                {myActiveParticipant?.is_pinned ? <><PinOff size={13} /> Unpin</> : <><Pin size={13} /> Pin</>}
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() =>
                  handleToggleConvPref(
                    activeConv,
                    { p_is_muted: !myActiveParticipant?.is_muted },
                    myActiveParticipant?.is_muted ? 'Conversation unmuted.' : 'Conversation muted.',
                  )
                }
              >
                {myActiveParticipant?.is_muted ? <><Bell size={13} /> Unmute</> : <><BellOff size={13} /> Mute</>}
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() =>
                  handleToggleConvPref(
                    activeConv,
                    { p_is_archived: !myActiveParticipant?.is_archived },
                    myActiveParticipant?.is_archived ? 'Conversation unarchived.' : 'Conversation archived.',
                    !myActiveParticipant?.is_archived,
                  )
                }
              >
                {myActiveParticipant?.is_archived ? <><ArchiveRestore size={13} /> Unarchive</> : <><Archive size={13} /> Archive</>}
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={async () => {
                  const nextTtl = activeConv.disappearing_ttl_seconds ? null : 86400;
                  await supabase.from('conversations').update({ disappearing_ttl_seconds: nextTtl }).eq('id', activeConv.id);
                  void loadConversations({ silent: true });
                }}
              >
                {activeConv.disappearing_ttl_seconds ? 'Disable 24h Timer' : 'Enable 24h Timer'}
              </button>
            </div>
          </div>

          {/* Encrypted Chat Backup */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Encrypted Chat Backup</div>
            <input
              type="password"
              className="z-input"
              placeholder="Passphrase (8+ chars)"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
            />
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleEncryptedBackup}>
              <Download size={14} /> Export AES-256 Backup
            </button>
          </div>

          {/* Separate Destructive & Safety Actions */}
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Safety &amp; Cleanup (Independent Actions)</div>
            <button
              type="button"
              className="z-btn z-btn-secondary z-btn-sm"
              onClick={() => setPendingConfirm({ kind: 'clear_chat', conv: activeConv })}
            >
              <Eraser size={13} /> Clear Chat History
            </button>
            <button
              type="button"
              className="z-btn z-btn-danger z-btn-sm"
              onClick={() => setPendingConfirm({ kind: 'delete_chat', conv: activeConv })}
            >
              <Trash2 size={13} /> Delete Conversation
            </button>
            {activeConv.type === 'direct' && (() => {
              const peer = activeConv.participants?.find((p) => p.user_id !== user.id);
              if (!peer) return null;
              return (
                <button
                  type="button"
                  className="z-btn z-btn-danger z-btn-sm"
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'block_peer',
                      peerId: peer.user_id,
                      peerUsername: peer.profile?.username ?? 'user',
                    })
                  }
                >
                  <Ban size={13} /> Block @{peer.profile?.username ?? 'User'}
                </button>
              );
            })()}
            <button
              type="button"
              className="z-btn z-btn-danger z-btn-sm"
              onClick={() =>
                setReportTarget({
                  type: 'message',
                  id: activeConv.id,
                  label: getConvLabel(activeConv),
                })
              }
            >
              <ShieldAlert size={13} /> Report Conversation
            </button>
          </div>
        </aside>
      )}

      {/* Create Poll Modal */}
      {pollModalOpen && (
        <div className="z-modal-backdrop" onClick={() => setPollModalOpen(false)} role="dialog" aria-modal="true">
          <form className="z-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreatePoll} style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <BarChart2 size={16} /> Create Chat Poll
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setPollModalOpen(false)}><X size={17} /></button>
            </div>
            <input className="z-input" placeholder="Poll question..." value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} required />
            {pollOptions.map((opt, idx) => (
              <input
                key={idx}
                className="z-input"
                placeholder={`Option ${idx + 1}`}
                value={opt}
                onChange={(e) => setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))}
              />
            ))}
            {pollOptions.length < 5 && (
              <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setPollOptions((prev) => [...prev, ''])}>
                + Add Option
              </button>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setPollModalOpen(false)}>Cancel</button>
              <button type="submit" className="z-btn z-btn-primary z-btn-sm">Send Poll</button>
            </div>
          </form>
        </div>
      )}

      {/* Schedule Message (Time Capsule) Modal */}
      {scheduleModalOpen && (
        <div className="z-modal-backdrop" onClick={() => setScheduleModalOpen(false)} role="dialog" aria-modal="true">
          <form className="z-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleScheduleMessage} style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={16} /> Message Time Capsule
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setScheduleModalOpen(false)}><X size={17} /></button>
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              Schedule a message to be delivered automatically to this conversation at your chosen time.
            </p>
            <textarea className="z-textarea" rows={3} placeholder="Message to deliver later..." value={scheduleBody} onChange={(e) => setScheduleBody(e.target.value)} required />
            <input type="datetime-local" className="z-input" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} required />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setScheduleModalOpen(false)}>Cancel</button>
              <button type="submit" className="z-btn z-btn-primary z-btn-sm">Schedule Delivery</button>
            </div>
          </form>
        </div>
      )}

      {/* Share Contact Card Modal */}
      {contactPickerOpen && (
        <div className="z-modal-backdrop" onClick={() => setContactPickerOpen(false)} role="dialog" aria-modal="true">
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Contact size={16} /> Share ZUNIVO Contact
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setContactPickerOpen(false)}><X size={17} /></button>
            </div>
            <input className="z-input" placeholder="Search @username or name..." value={contactQuery} onChange={(e) => void handleSearchContacts(e.target.value)} />
            <div style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {contactResults.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="z-card-elevated"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10 }}
                  onClick={() => void handleSendContactCard(c)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <UserAvatar name={c.display_name} src={c.avatar_url} size={30} />
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>{c.display_name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>@{c.username}</div>
                    </div>
                  </div>
                  <span className="z-pill info">Share</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* New Chat / Group Modal */}
      {newChatOpen && (
        <div className="z-modal-backdrop" onClick={() => setNewChatOpen(false)} role="dialog" aria-modal="true">
          <div className="z-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>Start Conversation</h3>
              <button type="button" className="z-btn-icon" onClick={() => setNewChatOpen(false)}><X size={18} /></button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button type="button" className={`z-btn z-btn-sm ${newChatMode === 'direct' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setNewChatMode('direct')}>1:1 Encrypted Chat</button>
              <button type="button" className={`z-btn z-btn-sm ${newChatMode === 'group' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setNewChatMode('group')}><Users size={14} /> Group Chat</button>
            </div>
            {newChatMode === 'group' && (
              <input className="z-input" placeholder="Group name" value={groupTitle} onChange={(e) => setGroupTitle(e.target.value)} style={{ marginBottom: 10 }} />
            )}
            <input className="z-input" placeholder="Search by @username, name, or exact ZNV-... ID..." value={userSearch} onChange={(e) => handleSearchUsers(e.target.value)} />
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {foundUsers.map((u) => {
                const picked = selectedMembers.some((m) => m.id === u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() =>
                      setSelectedMembers((prev) =>
                        picked ? prev.filter((x) => x.id !== u.id) : newChatMode === 'direct' ? [u] : [...prev, u],
                      )
                    }
                    className="z-card-elevated"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 10 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <UserAvatar name={u.display_name} src={u.avatar_url} size={32} />
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{u.display_name}</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>@{u.username}</div>
                      </div>
                    </div>
                    {picked && <span className="z-pill info">Selected</span>}
                  </button>
                );
              })}
              {userSearch.length >= 2 && foundUsers.length === 0 && (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', padding: 12, textAlign: 'center' }}>
                  No matching ZUNIVO accounts found. Register another user or invite friends to join.
                </div>
              )}
            </div>
            <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="z-btn z-btn-secondary" onClick={() => setNewChatOpen(false)}>Cancel</button>
              <button type="button" className="z-btn z-btn-primary" disabled={selectedMembers.length === 0} onClick={createConversation}>
                Create Chat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="z-modal-backdrop" onClick={() => !actionBusy && setForwardMsg(null)} role="dialog" aria-modal="true">
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Forward size={16} /> Forward Message
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setForwardMsg(null)}><X size={17} /></button>
            </div>
            <div className="z-card-elevated truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              {getReadableMessageText(forwardMsg)}
            </div>
            <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {conversations.filter((c) => !c.participants?.find((p) => p.user_id === user.id)?.deleted_at).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={actionBusy}
                  className="z-card-elevated"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10 }}
                  onClick={() => handleForwardToConversation(c)}
                >
                  <span className="truncate" style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{getConvLabel(c)}</span>
                  <span className="z-pill info">Send</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Safety Number Verification Modal */}
      {safetyModalOpen && (
        <div className="z-modal-backdrop" onClick={() => setSafetyModalOpen(false)} role="dialog" aria-modal="true">
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Lock size={18} style={{ color: 'var(--status-success)' }} /> Multi-Device E2EE v2 Safety Number
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setSafetyModalOpen(false)}><X size={18} /></button>
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Protocol: WebCrypto Multi-Device Envelope E2EE v2 (per-message 256-bit AES-GCM CEK wrapped individually for every authorized Android &amp; desktop device via ECDH NIST P-256 + HKDF-SHA-256). Private keys never leave your device.
            </p>
            <div className="z-card-elevated font-mono" style={{ textAlign: 'center', letterSpacing: '0.08em', fontSize: 'var(--text-sm)', lineHeight: 1.9 }}>
              {safetyNumber || 'Generating device identity fingerprint...'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Link to="/devices" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setSafetyModalOpen(false)}>
                Manage Linked Devices
              </Link>
              <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setSafetyModalOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-Chat / Global Wallpaper Picker */}
      <WallpaperPickerModal
        open={wallpaperOpen}
        initialScope={activeConv ? 'single_chat' : 'all_chats'}
        conversationId={activeConv?.id ?? null}
        conversationTitle={activeConv ? getConvLabel(activeConv) : null}
        currentConversationWallpaper={myActiveParticipant?.chat_wallpaper ?? null}
        onClose={() => setWallpaperOpen(false)}
        onApplied={async (msg) => {
          setFeedback({ type: 'success', text: msg });
          await loadConversations({ silent: true });
        }}
      />

      {/* Destructive Action Confirmation Dialog */}
      {confirmDialogConfig && (
        <ConfirmDialog
          open
          title={confirmDialogConfig.title}
          description={confirmDialogConfig.description}
          confirmLabel={confirmDialogConfig.confirmLabel}
          danger={confirmDialogConfig.danger}
          busy={actionBusy}
          onConfirm={executePendingConfirm}
          onCancel={() => setPendingConfirm(null)}
        />
      )}

      {/* Report Modal */}
      {reportTarget && (
        <ReportModal
          open
          reporterId={user.id}
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          targetLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
          onSubmitted={(text) => setFeedback({ type: 'success', text })}
        />
      )}

      {/* Gallery Media Preview, Captions, View Once & Upload Progress Modal */}
      <MediaGalleryComposerModal
        open={mediaGalleryOpen}
        items={stagedMedia}
        isE2eeConversation={Boolean(activeConv?.is_e2ee_enabled)}
        sending={mediaSending}
        onAddMoreFiles={(files) => stageFilesForGallery(files)}
        onUpdateItem={(id, patch) => {
          setStagedMedia((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
        }}
        onRemoveItem={(id) => {
          setStagedMedia((prev) => {
            const target = prev.find((it) => it.id === id);
            if (target?.previewUrl) {
              try { URL.revokeObjectURL(target.previewUrl); } catch { /* ignore */ }
            }
            const next = prev.filter((it) => it.id !== id);
            if (next.length === 0) setMediaGalleryOpen(false);
            return next;
          });
        }}
        onSendAll={() => void handleSendStagedMedia()}
        onRetryFailed={(id) => void handleRetryStagedItem(id)}
        onCancelUpload={handleCancelMediaUpload}
        onClose={closeMediaGallery}
      />

      {/* Full-Screen Media Lightbox & View Once Ephemeral Viewer */}
      <MediaLightboxModal
        media={lightboxMedia}
        onClose={() => setLightboxMedia(null)}
      />
    </div>
  );
};
