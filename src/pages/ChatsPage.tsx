import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  Eraser,
  EyeOff,
  FileText,
  Forward,
  Image as ImageIcon,
  Info,
  KeyRound,
  Lock,
  MessageSquarePlus,
  Mic,
  Palette,
  Paperclip,
  Phone,
  Pin,
  PinOff,
  Reply,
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
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { useTheme } from '../contexts/ThemeContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { getWallpaperSurfaceStyle, resolveWallpaperPreset } from '../lib/wallpapers';
import { dispatchVerifiedNotification, setActiveConversationTracker } from '../lib/notifications';
import { setAndroidActiveConversation } from '../lib/nativeBridge';
import {
  computeSafetyNumber,
  decryptMessageText,
  deriveSharedAesKey,
  encryptChatBackup,
  encryptMessageText,
} from '../lib/e2ee';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmojiPickerPopover, QUICK_REACTIONS } from '../components/EmojiPickerPopover';
import { ReportModal } from '../components/ReportModal';
import { WallpaperPickerModal } from '../components/WallpaperPickerModal';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { Conversation, FriendDirectoryUser, Message, PublicProfile } from '../types/database';

type FilterTab = 'all' | 'groups' | 'requests' | 'archived' | 'starred';

type PendingConfirm =
  | { kind: 'delete_for_me'; msg: Message }
  | { kind: 'delete_for_everyone'; msg: Message }
  | { kind: 'clear_chat'; conv: Conversation }
  | { kind: 'delete_chat'; conv: Conversation }
  | { kind: 'block_peer'; peerId: string; peerUsername: string }
  | null;

export const ChatsPage: React.FC = () => {
  const { user, profile, e2eeKeys, deviceId } = useAuth();
  const { startDirectCall, startGroupCall } = useCall();
  const { resolved, appearance } = useTheme();
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [mediaGalleryOpen, setMediaGalleryOpen] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([]);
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
  const [recording, setRecording] = useState(false);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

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
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const sharedKeyCacheRef = useRef<Record<string, CryptoKey>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Keep native Android & foreground overlay informed of the currently viewed chat for active-chat suppression
  useEffect(() => {
    setActiveConversationTracker(activeConvId ?? '');
    void setAndroidActiveConversation(activeConvId ?? '');
    return () => {
      setActiveConversationTracker('');
      void setAndroidActiveConversation('');
    };
  }, [activeConvId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  const myActiveParticipant = useMemo(
    () => activeConv?.participants?.find((p) => p.user_id === user?.id) ?? null,
    [activeConv, user?.id],
  );

  const loadConversations = useCallback(async () => {
    if (!user?.id) {
      setLoadingConvs(false);
      return;
    }
    setLoadingConvs(true);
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
      setLoadingConvs(false);
      return;
    }

    const [{ data: convData }, { data: allParts }] = await Promise.all([
      supabase
        .from('conversations')
        .select('*')
        .in('id', convIds)
        .order('last_message_at', { ascending: false }),
      supabase
        .from('conversation_participants')
        .select('conversation_id, user_id, role, status, is_muted, is_archived, is_pinned, unread_count, cleared_at, deleted_at, chat_wallpaper')
        .in('conversation_id', convIds),
    ]);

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
    setLoadingConvs(false);
  }, [user?.id]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Realtime conversation list updates
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`conv-list:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_participants', filter: `user_id=eq.${user.id}` }, () => {
        loadConversations();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, loadConversations]);

  // Resolve E2EE shared key for direct chats
  const resolveConversationKey = useCallback(
    async (conv: Conversation): Promise<{ key: CryptoKey | null; peerPubJwk: JsonWebKey | null }> => {
      if (!e2eeKeys || !user?.id || conv.type !== 'direct') return { key: null, peerPubJwk: null };
      const peer = conv.participants?.find((p) => p.user_id !== user.id);
      if (!peer) return { key: null, peerPubJwk: null };

      const { data: peerDev } = await supabase
        .from('user_devices')
        .select('e2ee_identity_pub_jwk')
        .eq('user_id', peer.user_id)
        .is('revoked_at', null)
        .not('e2ee_identity_pub_jwk', 'is', null)
        .order('last_active_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const peerJwk = (peerDev?.e2ee_identity_pub_jwk as JsonWebKey | null) ?? null;
      if (!peerJwk) return { key: null, peerPubJwk: null };

      if (sharedKeyCacheRef.current[conv.id]) {
        return { key: sharedKeyCacheRef.current[conv.id], peerPubJwk: peerJwk };
      }

      const derived = await deriveSharedAesKey(e2eeKeys.privateKey, peerJwk, conv.id);
      sharedKeyCacheRef.current[conv.id] = derived;
      return { key: derived, peerPubJwk: peerJwk };
    },
    [e2eeKeys, user?.id],
  );

  const loadMessages = useCallback(async () => {
    if (!activeConv || !user?.id) return;
    setLoadingMsgs(true);
    const { data, error } = await supabase
      .from('messages')
      .select('*, reactions:message_reactions(id,user_id,emoji), receipts:message_receipts(user_id,delivered_at,read_at)')
      .eq('conversation_id', activeConv.id)
      .order('created_at', { ascending: true })
      .limit(200);

    if (error) {
      setFeedback({ type: 'danger', text: `Failed to load messages: ${error.message}` });
      setLoadingMsgs(false);
      return;
    }

    const rawList = ((data ?? []) as unknown as Message[]).filter(
      (m) => !(m.deleted_for_users ?? []).includes(user.id),
    );
    const senderMap = await fetchPublicProfilesMap(rawList.map((m) => m.sender_id));
    const list = rawList.map((m) => ({ ...m, sender: senderMap[m.sender_id] as unknown as Message['sender'] }));
    setMessages(list);

    // Clear own unread count and record real read receipts
    await supabase
      .from('conversation_participants')
      .update({ unread_count: 0, last_read_at: new Date().toISOString() })
      .eq('conversation_id', activeConv.id)
      .eq('user_id', user.id);

    if (profile?.read_receipts_enabled) {
      const incomingIds = list.filter((m) => m.sender_id !== user.id).slice(-25).map((m) => m.id);
      if (incomingIds.length > 0) {
        await supabase.from('message_receipts').upsert(
          incomingIds.map((mid) => ({ message_id: mid, user_id: user.id, read_at: new Date().toISOString() })),
          { onConflict: 'message_id,user_id' },
        );
      }
    }

    const { key, peerPubJwk } = await resolveConversationKey(activeConv);
    if (e2eeKeys && peerPubJwk) {
      computeSafetyNumber(e2eeKeys.publicJwk, peerPubJwk).then(setSafetyNumber);
    } else if (e2eeKeys) {
      setSafetyNumber(e2eeKeys.fingerprint);
    }

    if (key) {
      const dec: Record<string, string> = {};
      for (const m of list) {
        if (m.is_e2ee && m.ciphertext && m.iv) {
          try {
            dec[m.id] = await decryptMessageText(m.ciphertext, m.iv, key);
          } catch {
            dec[m.id] = '[Encrypted with a different device key]';
          }
        }
      }
      setDecryptedMap(dec);
    } else {
      setDecryptedMap({});
    }
    setLoadingMsgs(false);
  }, [activeConv, user?.id, profile?.read_receipts_enabled, resolveConversationKey, e2eeKeys]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  // Realtime messages + receipts + typing broadcast
  useEffect(() => {
    if (!activeConvId || !user?.id) return;
    const ch = supabase
      .channel(`chat-room:${activeConvId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `conversation_id=eq.${activeConvId}` },
        () => {
          loadMessages();
        },
      )
      .on('broadcast', { event: 'typing' }, (payload) => {
        const name = String(payload.payload?.name ?? '');
        if (name && name !== profile?.display_name) {
          setTypingUsers((prev) => (prev.includes(name) ? prev : [...prev, name]));
          setTimeout(() => setTypingUsers((prev) => prev.filter((n) => n !== name)), 2500);
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [activeConvId, user?.id, profile?.display_name, loadMessages]);

  const broadcastTyping = () => {
    if (!activeConvId || !profile?.display_name) return;
    supabase.channel(`chat-room:${activeConvId}`).send({
      type: 'broadcast',
      event: 'typing',
      payload: { name: profile.display_name },
    });
  };

  const getReadableMessageText = useCallback(
    (m: Message): string => {
      if (m.deleted_for_everyone_at) return 'This message was deleted';
      if (m.is_e2ee) return decryptedMap[m.id] ?? '[Encrypted message]';
      return m.body ?? '';
    },
    [decryptedMap],
  );

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !user?.id || !composerText.trim()) return;
    const text = composerText.trim();

    if (editingMsg) {
      const { error: editErr } = await supabase
        .from('messages')
        .update({ body: text, is_edited: true, edited_at: new Date().toISOString() })
        .eq('id', editingMsg.id)
        .eq('sender_id', user.id);
      if (editErr) {
        setFeedback({ type: 'danger', text: `Edit failed: ${editErr.message}` });
        return;
      }
      setEditingMsg(null);
      setComposerText('');
      loadMessages();
      return;
    }

    const { key } = await resolveConversationKey(activeConv);
    let payload: Record<string, unknown> = {
      conversation_id: activeConv.id,
      sender_id: user.id,
      sender_device_id: deviceId,
      message_type: 'text',
      reply_to_id: replyTo?.id ?? null,
      expires_at: activeConv.disappearing_ttl_seconds
        ? new Date(Date.now() + activeConv.disappearing_ttl_seconds * 1000).toISOString()
        : null,
    };

    if (key && activeConv.is_e2ee_enabled) {
      const enc = await encryptMessageText(text, key);
      payload = { ...payload, is_e2ee: true, ciphertext: enc.ciphertext, iv: enc.iv, body: null };
    } else {
      payload = { ...payload, is_e2ee: false, body: text };
    }

    const { data: insertedMsg, error } = await supabase.from('messages').insert(payload).select('id').single();
    if (error) {
      setFeedback({ type: 'danger', text: `Send failed: ${error.message}` });
      return;
    }

    await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', activeConv.id);
    if (insertedMsg?.id) {
      void dispatchVerifiedNotification({ eventType: 'message', messageId: insertedMsg.id });
    }
    setComposerText('');
    setReplyTo(null);
    await loadMessages();
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleForwardToConversation = async (targetConv: Conversation) => {
    if (!forwardMsg || !user?.id) return;
    setActionBusy(true);
    const plain = getReadableMessageText(forwardMsg);
    const { key } = await resolveConversationKey(targetConv);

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

    if (forwardMsg.message_type === 'text' && key && targetConv.is_e2ee_enabled) {
      const enc = await encryptMessageText(plain, key);
      payload = { ...payload, is_e2ee: true, ciphertext: enc.ciphertext, iv: enc.iv, body: null };
    } else {
      payload = { ...payload, is_e2ee: false, body: plain };
    }

    const { data: fwdMsg, error } = await supabase.from('messages').insert(payload).select('id').single();
    setActionBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: `Forward failed: ${error.message}` });
      return;
    }
    await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', targetConv.id);
    if (fwdMsg?.id) {
      void dispatchVerifiedNotification({ eventType: 'message', messageId: fwdMsg.id });
    }
    setForwardMsg(null);
    setFeedback({ type: 'success', text: `Message forwarded to ${getConvLabel(targetConv)}.` });
    if (targetConv.id === activeConvId) loadMessages();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeConv || !user?.id) return;
    const path = `${user.id}/${activeConv.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: upErr } = await supabase.storage.from('chat-media').upload(path, file);
    if (upErr) {
      setFeedback({ type: 'danger', text: `Upload failed: ${upErr.message}` });
      return;
    }
    const { data: signed } = await supabase.storage.from('chat-media').createSignedUrl(path, 60 * 60 * 24 * 7);
    const msgType = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
        ? 'video'
        : 'document';

    const { data: mediaMsg, error: insErr } = await supabase
      .from('messages')
      .insert({
        conversation_id: activeConv.id,
        sender_id: user.id,
        message_type: msgType,
        body: file.name,
        media_url: signed?.signedUrl ?? path,
        media_mime_type: file.type,
        media_size_bytes: file.size,
        media_filename: file.name,
      })
      .select('id')
      .single();
    if (insErr) {
      setFeedback({ type: 'danger', text: `Attachment send failed: ${insErr.message}` });
    } else {
      await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', activeConv.id);
      if (mediaMsg?.id) {
        void dispatchVerifiedNotification({ eventType: 'message', messageId: mediaMsg.id });
      }
      loadMessages();
    }
    e.target.value = '';
  };

  const toggleVoiceRecord = async () => {
    if (!activeConv || !user?.id) return;
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mr.ondataavailable = (ev) => audioChunksRef.current.push(ev.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const path = `${user.id}/${activeConv.id}/voice_${Date.now()}.webm`;
        const { error: upErr } = await supabase.storage.from('chat-media').upload(path, blob);
        if (!upErr) {
          const { data: signed } = await supabase.storage.from('chat-media').createSignedUrl(path, 60 * 60 * 24 * 7);
          const { data: voiceMsg } = await supabase
            .from('messages')
            .insert({
              conversation_id: activeConv.id,
              sender_id: user.id,
              message_type: 'voice',
              body: 'Voice message',
              media_url: signed?.signedUrl ?? path,
              media_mime_type: 'audio/webm',
              media_size_bytes: blob.size,
            })
            .select('id')
            .single();
          if (voiceMsg?.id) {
            void dispatchVerifiedNotification({ eventType: 'message', messageId: voiceMsg.id });
          }
          loadMessages();
        } else {
          setFeedback({ type: 'danger', text: `Voice upload failed: ${upErr.message}` });
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setFeedback({ type: 'danger', text: 'Microphone permission denied or unavailable on this device.' });
    }
  };

  const handleReact = async (msgId: string, emoji: string) => {
    if (!user?.id) return;
    await supabase.from('message_reactions').upsert({ message_id: msgId, user_id: user.id, emoji });
    loadMessages();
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
    loadConversations();
  };

  const handlePinMessage = async (msg: Message) => {
    await supabase.from('messages').update({ is_pinned: !msg.is_pinned }).eq('id', msg.id);
    loadMessages();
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
    await loadConversations();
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
          await loadMessages();
        }
      } else if (pendingConfirm.kind === 'delete_for_everyone') {
        const { error } = await supabase.rpc('delete_message_for_everyone', { p_message_id: pendingConfirm.msg.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Message deleted for everyone in this conversation.' });
          await loadMessages();
        }
      } else if (pendingConfirm.kind === 'clear_chat') {
        const { error } = await supabase.rpc('clear_conversation_history', { p_conversation_id: pendingConfirm.conv.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Chat history cleared for your account. Block status is unchanged.' });
          await loadMessages();
          await loadConversations();
        }
      } else if (pendingConfirm.kind === 'delete_chat') {
        const { error } = await supabase.rpc('delete_conversation_for_me', { p_conversation_id: pendingConfirm.conv.id });
        if (error) setFeedback({ type: 'danger', text: error.message });
        else {
          setFeedback({ type: 'success', text: 'Conversation deleted from your list. Block status is unchanged.' });
          setActiveConvId(null);
          setShowInfo(false);
          setMessages([]);
          await loadConversations();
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
          await loadConversations();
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
      await loadConversations();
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
    await loadConversations();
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
        (other?.zunivo_uid ?? '').toLowerCase().includes(q)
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
          description: 'This permanently clears the message text, ciphertext, attachments, and reactions for all participants (available within 60 minutes of sending).',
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>Messages</h2>
            <div style={{ display: 'flex', gap: 4 }}>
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
                <MessageSquarePlus size={15} /> New Chat
              </button>
            </div>
          </div>
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="z-input"
              placeholder="Search conversations or @username..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: 32 }}
            />
          </div>
          <div className="z-hscroll" style={{ gap: 6 }}>
            {(['all', 'groups', 'requests', 'archived', 'starred'] as FilterTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterTab(t)}
                className={`z-pill ${filterTab === t ? 'info' : ''}`}
                style={{ textTransform: 'capitalize', cursor: 'pointer' }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {loadingConvs ? (
            <LoadingBlock rows={3} />
          ) : filteredConversations.length === 0 ? (
            <EmptyState
              title={filterTab === 'archived' ? 'No archived chats' : filterTab === 'starred' ? 'No starred conversations' : 'No conversations yet'}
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
                  <UserAvatar name={label} src={other?.avatar_url} size={42} online={other?.is_online} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{label}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        {me?.is_pinned && <Pin size={11} style={{ color: 'var(--brand-cobalt-bright)' }} />}
                        {me?.is_muted && <BellOff size={11} style={{ color: 'var(--text-muted)' }} />}
                        {c.is_e2ee_enabled && <Lock size={11} style={{ color: 'var(--status-success)' }} />}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 2 }}>
                      <span className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        {c.type === 'group' ? `${c.participants?.length ?? 1} members` : `@${other?.username ?? 'member'}`}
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
        }}
      >
        {!activeConv ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, ...getWallpaperSurfaceStyle(appearance.chatWallpaper, resolved, appearance.chatWallpaperOpacity) }}>
            <div className="z-card" style={{ background: 'var(--bg-glass)', backdropFilter: 'blur(16px)', maxWidth: 420 }}>
              <EmptyState
                icon={<Lock size={34} />}
                title="Select a conversation"
                description="Direct chats use WebCrypto ECDH P-256 + AES-256-GCM encryption with customizable chat wallpapers and full thread controls."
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
                  <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                    {getConvLabel(activeConv)}
                  </div>
                  <div className="truncate" style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    {typingUsers.length > 0
                      ? `${typingUsers.join(', ')} typing...`
                      : activeConv.is_e2ee_enabled
                        ? 'End-to-end encrypted (ECDH-P256 / AES-256-GCM)'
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

            {feedback && (
              <div className={`z-alert ${feedback.type}`} style={{ margin: 8, padding: '8px 12px', fontSize: 'var(--text-xs)' }}>
                <span style={{ flex: 1 }}>{feedback.text}</span>
                <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
              </div>
            )}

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

            {/* Messages Scroll View with Custom / Per-Chat Wallpaper */}
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                backgroundColor: 'var(--bg-canvas)',
                ...activeWallpaperStyle,
              }}
            >
              {loadingMsgs ? (
                <LoadingBlock rows={2} />
              ) : messages.length === 0 ? (
                <div className="z-card" style={{ margin: 'auto', background: 'var(--bg-glass)', backdropFilter: 'blur(14px)', maxWidth: 380 }}>
                  <EmptyState
                    icon={<Lock size={28} />}
                    title="Conversation ready"
                    description="Send your first encrypted text, voice note, image, video, or PDF document."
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
                    const canDeleteForEveryone =
                      isMine && !m.deleted_for_everyone_at && Date.now() - new Date(m.created_at).getTime() <= 60 * 60 * 1000;

                    return (
                      <div
                        key={m.id}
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
                            borderRadius: isMine ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                            background: isMine ? 'var(--bubble-own)' : 'var(--bubble-peer)',
                            color: isMine ? 'var(--bubble-own-text)' : 'var(--bubble-peer-text)',
                            border: m.is_pinned ? '1px solid var(--status-warning)' : '1px solid var(--border-subtle)',
                            boxShadow: 'var(--shadow-sm)',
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

                          {!m.deleted_for_everyone_at && m.message_type === 'image' && m.media_url && (
                            <img src={m.media_url} alt={m.media_filename ?? 'Image'} style={{ borderRadius: 10, marginBottom: 6, maxHeight: 260 }} />
                          )}
                          {!m.deleted_for_everyone_at && m.message_type === 'video' && m.media_url && (
                            <video src={m.media_url} controls style={{ borderRadius: 10, marginBottom: 6, maxHeight: 260, width: '100%' }} />
                          )}
                          {!m.deleted_for_everyone_at && m.message_type === 'voice' && m.media_url && (
                            <audio src={m.media_url} controls style={{ width: '100%', maxWidth: 260, marginBottom: 4 }} />
                          )}
                          {!m.deleted_for_everyone_at && m.message_type === 'document' && m.media_url && (
                            <a href={m.media_url} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'underline', marginBottom: 4 }}>
                              <FileText size={16} /> {m.media_filename ?? 'Document'}
                            </a>
                          )}

                          <div className="break-words" style={{ fontSize: 'var(--text-sm)', fontStyle: m.deleted_for_everyone_at ? 'italic' : 'normal', opacity: m.deleted_for_everyone_at ? 0.78 : 1 }}>
                            {text}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 5, marginTop: 4, fontSize: 10.5, opacity: 0.8 }}>
                            {starredMsgIds.has(m.id) && <Star size={10} style={{ color: 'var(--status-warning)' }} />}
                            {m.is_e2ee && <Lock size={10} />}
                            {m.is_edited && <span>edited</span>}
                            <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            {isMine && (
                              isReadByPeer
                                ? <CheckCheck size={13} style={{ color: '#38bdf8' }} aria-label="Read" />
                                : <Check size={12} aria-label="Sent" />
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

                        {/* Message Actions Bar with Quick Reactions & Full Emoji Picker */}
                        <div style={{ display: 'flex', gap: 3, marginTop: 3, flexWrap: 'wrap', opacity: 0.9, alignItems: 'center' }}>
                          {!m.deleted_for_everyone_at && (
                            <>
                              <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => setReplyTo(m)} title="Reply"><Reply size={12} /></button>
                              <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => setForwardMsg(m)} title="Forward message"><Forward size={12} /></button>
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
                              <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => { navigator.clipboard?.writeText(text); setFeedback({ type: 'info', text: 'Copied to clipboard.' }); }} title="Copy"><Copy size={12} /></button>
                              <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handlePinMessage(m)} title={m.is_pinned ? 'Unpin' : 'Pin'}><Pin size={12} /></button>
                              <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleStarMessage(m.id)} title={starredMsgIds.has(m.id) ? 'Unstar' : 'Star'}><Star size={12} /></button>
                              {isMine && !m.is_e2ee && (
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => { setEditingMsg(m); setComposerText(text); }} title="Edit"><Edit3 size={12} /></button>
                              )}
                              {canDeleteForEveryone && (
                                <button
                                  type="button"
                                  className="z-btn-ghost"
                                  style={{ fontSize: 11, padding: '2px 5px', color: 'var(--status-danger)' }}
                                  onClick={() => setPendingConfirm({ kind: 'delete_for_everyone', msg: m })}
                                  title="Delete for everyone"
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
                  onSelect={(em) => setComposerText((prev) => `${prev}${em}`)}
                  onClose={() => setComposerEmojiOpen(false)}
                />
              </div>
            )}

            {/* Keyboard-aware Composer */}
            <form
              onSubmit={handleSendMessage}
              style={{
                padding: '10px 10px',
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: 'var(--bg-surface)',
              }}
            >
              <input ref={fileInputRef} type="file" hidden onChange={handleFileUpload} accept="image/*,video/*,.pdf,.doc,.docx,.txt,.zip" />
              <button
                type="button"
                className="z-btn-icon"
                onClick={() => setComposerEmojiOpen((v) => !v)}
                title="Insert emoji"
                aria-label="Open emoji picker"
                style={{ color: composerEmojiOpen ? 'var(--brand-cobalt-bright)' : undefined }}
              >
                <Smile size={18} />
              </button>
              <button type="button" className="z-btn-icon" onClick={() => fileInputRef.current?.click()} title="Attach image, video, PDF or file" aria-label="Attach file">
                <Paperclip size={18} />
              </button>
              <button
                type="button"
                className="z-btn-icon"
                onClick={toggleVoiceRecord}
                title={recording ? 'Stop voice recording' : 'Record voice message'}
                aria-label="Voice message"
                style={{ color: recording ? 'var(--status-danger)' : undefined }}
              >
                {recording ? <Square size={17} /> : <Mic size={18} />}
              </button>
              <input
                type="text"
                className="z-input"
                placeholder="Write a message..."
                value={composerText}
                onFocus={() => setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 180)}
                onChange={(e) => { setComposerText(e.target.value); broadcastTyping(); }}
              />
              <button type="submit" className="z-btn z-btn-primary" style={{ paddingInline: 14 }} aria-label="Send message">
                <Send size={16} />
              </button>
            </form>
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
                            void loadConversations();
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
              Change Wallpaper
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
                  loadConversations();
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

      {/* New Chat / Group Modal */}
      {newChatOpen && (
        <div className="z-modal-backdrop" onClick={() => setNewChatOpen(false)}>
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
        <div className="z-modal-backdrop" onClick={() => !actionBusy && setForwardMsg(null)}>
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
        <div className="z-modal-backdrop" onClick={() => setSafetyModalOpen(false)}>
          <div className="z-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Lock size={18} style={{ color: 'var(--status-success)' }} /> E2EE Safety Number
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setSafetyModalOpen(false)}><X size={18} /></button>
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginBottom: 12 }}>
              Protocol: WebCrypto ECDH NIST P-256 + HKDF-SHA-256 + AES-256-GCM. Private keys are stored strictly on-device in IndexedDB / Android Keystore. Compare this fingerprint with your contact to verify end-to-end key integrity.
            </p>
            <div className="z-card-elevated font-mono" style={{ textAlign: 'center', letterSpacing: '0.08em', fontSize: 'var(--text-sm)', lineHeight: 1.9 }}>
              {safetyNumber || 'Generating device identity fingerprint...'}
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
          await loadConversations();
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
    </div>
  );
};
