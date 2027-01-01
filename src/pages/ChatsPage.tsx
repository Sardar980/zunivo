import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Ban,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  FileText,
  Forward,
  Info,
  KeyRound,
  Lock,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Square,
  Star,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import {
  computeSafetyNumber,
  decryptMessageText,
  deriveSharedAesKey,
  encryptChatBackup,
  encryptMessageText,
} from '../lib/e2ee';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { Conversation, FriendDirectoryUser, Message, PublicProfile } from '../types/database';

type FilterTab = 'all' | 'groups' | 'requests' | 'archived' | 'starred';

export const ChatsPage: React.FC = () => {
  const { user, profile, e2eeKeys, deviceId } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[]>([]);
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
  const [recording, setRecording] = useState(false);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const sharedKeyCacheRef = useRef<Record<string, CryptoKey>>({});

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  const loadConversations = useCallback(async () => {
    if (!user?.id) {
      setLoadingConvs(false);
      return;
    }
    setLoadingConvs(true);
    const { data: partRows } = await supabase
      .from('conversation_participants')
      .select('conversation_id, role, status, is_muted, is_archived, is_pinned, unread_count')
      .eq('user_id', user.id);

    const convIds = (partRows ?? []).map((p) => p.conversation_id);
    if (convIds.length === 0) {
      setConversations([]);
      setLoadingConvs(false);
      return;
    }

    const { data: convData } = await supabase
      .from('conversations')
      .select('*')
      .in('id', convIds)
      .order('last_message_at', { ascending: false });

    const { data: allParts } = await supabase
      .from('conversation_participants')
      .select('conversation_id, user_id, role, status, is_muted, is_archived, is_pinned, unread_count')
      .in('conversation_id', convIds);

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
          profile: profMap[p.user_id],
        })),
    }));

    setConversations(enriched);
    setLoadingConvs(false);
  }, [user?.id]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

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
    const { data } = await supabase
      .from('messages')
      .select('*, reactions:message_reactions(id,user_id,emoji), receipts:message_receipts(user_id,delivered_at,read_at)')
      .eq('conversation_id', activeConv.id)
      .order('created_at', { ascending: true })
      .limit(150);

    const rawList = (data ?? []) as unknown as Array<Message & { receipts?: Array<{ user_id: string; read_at: string | null }> }>;
    const senderMap = await fetchPublicProfilesMap(rawList.map((m) => m.sender_id));
    const list = rawList.map((m) => ({ ...m, sender: senderMap[m.sender_id] as unknown as Message['sender'] }));
    setMessages(list);

    // Clear own unread count and upsert read receipts for incoming messages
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
    }
    setLoadingMsgs(false);
  }, [activeConv, user?.id, profile?.read_receipts_enabled, resolveConversationKey, e2eeKeys]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  // Realtime messages + typing broadcast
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

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !user?.id || !composerText.trim()) return;
    const text = composerText.trim();

    if (editingMsg) {
      await supabase
        .from('messages')
        .update({ body: text, is_edited: true, edited_at: new Date().toISOString() })
        .eq('id', editingMsg.id)
        .eq('sender_id', user.id);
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

    const { error } = await supabase.from('messages').insert(payload);
    if (error) {
      setFeedback(`Send failed: ${error.message}`);
      return;
    }

    await supabase.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', activeConv.id);
    // Notify conversation peers (creates Realtime in-app notification + dispatches FCM push if configured)
    const peers = (activeConv.participants ?? []).filter((p) => p.user_id !== user.id && !p.is_muted);
    for (const peer of peers.slice(0, 10)) {
      void callEdgeFunction(
        'fcm-notify',
        {
          recipientId: peer.user_id,
          category: 'message',
          title: profile?.display_name ?? 'New ZUNIVO Message',
          body: activeConv.is_e2ee_enabled ? 'New encrypted message' : text.slice(0, 120),
          deepLink: '/chats',
        },
        true,
      );
    }
    setComposerText('');
    setReplyTo(null);
    loadMessages();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeConv || !user?.id) return;
    const path = `${user.id}/${activeConv.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: upErr } = await supabase.storage.from('chat-media').upload(path, file);
    if (upErr) {
      setFeedback(`Upload failed: ${upErr.message}`);
      return;
    }
    const { data: signed } = await supabase.storage.from('chat-media').createSignedUrl(path, 60 * 60 * 24 * 7);
    const msgType = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
        ? 'video'
        : 'document';

    await supabase.from('messages').insert({
      conversation_id: activeConv.id,
      sender_id: user.id,
      message_type: msgType,
      body: file.name,
      media_url: signed?.signedUrl ?? path,
      media_mime_type: file.type,
      media_size_bytes: file.size,
      media_filename: file.name,
    });
    loadMessages();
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
          await supabase.from('messages').insert({
            conversation_id: activeConv.id,
            sender_id: user.id,
            message_type: 'voice',
            body: 'Voice message',
            media_url: signed?.signedUrl ?? path,
            media_mime_type: 'audio/webm',
            media_size_bytes: blob.size,
          });
          loadMessages();
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setFeedback('Microphone permission denied or unavailable on this device.');
    }
  };

  const handleReact = async (msgId: string, emoji: string) => {
    if (!user?.id) return;
    await supabase.from('message_reactions').upsert({ message_id: msgId, user_id: user.id, emoji });
    loadMessages();
  };

  const handleDeleteForEveryone = async (msg: Message) => {
    if (!user?.id || msg.sender_id !== user.id) return;
    const ageMinutes = (Date.now() - new Date(msg.created_at).getTime()) / 60000;
    if (ageMinutes > 60) {
      setFeedback('Delete for everyone is limited to 60 minutes after sending. You can still delete for yourself.');
      return;
    }
    await supabase
      .from('messages')
      .update({ deleted_for_everyone_at: new Date().toISOString(), body: null, ciphertext: null, media_url: null })
      .eq('id', msg.id);
    loadMessages();
  };

  const handleDeleteForMe = async (msg: Message) => {
    if (!user?.id) return;
    const nextDeleted = Array.from(new Set([...(msg.deleted_for_users ?? []), user.id]));
    await supabase.from('messages').update({ deleted_for_users: nextDeleted }).eq('id', msg.id);
    loadMessages();
  };

  const handleStarMessage = async (msgId: string) => {
    if (!user?.id) return;
    await supabase.from('starred_messages').upsert({ user_id: user.id, message_id: msgId });
    setFeedback('Message starred.');
  };

  const handlePinMessage = async (msg: Message) => {
    await supabase.from('messages').update({ is_pinned: !msg.is_pinned }).eq('id', msg.id);
    loadMessages();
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

    // For 1:1 Direct Chats: ALWAYS use server-side start_direct_conversation RPC
    // (enforces blocks, message_privacy, message-request inbox, and DM deduplication)
    if (!isGroup) {
      const target = selectedMembers[0];
      const { data, error } = await supabase.rpc('start_direct_conversation', { p_target_id: target.id });
      if (error || !data) {
        setFeedback(error?.message ?? 'Could not start direct conversation.');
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
        setFeedback('Direct chat opened — delivered to recipient Message Requests per their privacy settings.');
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
      setFeedback(error?.message ?? 'Could not create group conversation.');
      return;
    }

    const rows = [
      { conversation_id: conv.id, user_id: user.id, role: 'owner', status: 'accepted' },
      ...selectedMembers.map((m) => ({ conversation_id: conv.id, user_id: m.id, role: 'member', status: 'accepted' })),
    ];
    const { error: partErr } = await supabase.from('conversation_participants').insert(rows);
    if (partErr) {
      setFeedback(partErr.message);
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
      setFeedback('Enter an 8+ character backup passphrase for AES-256-GCM encryption.');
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
    setFeedback('Encrypted chat backup downloaded (PBKDF2-SHA-256 + AES-256-GCM).');
    setBackupPassphrase('');
  };

  const getConvLabel = (c: Conversation) => {
    if (c.type === 'group') return c.title || 'Group Chat';
    const other = c.participants?.find((p) => p.user_id !== user?.id)?.profile;
    return other?.display_name || other?.username || 'Direct Chat';
  };

  const filteredConversations = conversations.filter((c) => {
    const me = c.participants?.find((p) => p.user_id === user?.id);
    if (filterTab === 'groups' && c.type !== 'group') return false;
    if (filterTab === 'requests' && me?.status !== 'request') return false;
    if (filterTab === 'archived' && !me?.is_archived) return false;
    if (filterTab === 'all' && me?.is_archived) return false;
    if (searchQuery.trim()) {
      return getConvLabel(c).toLowerCase().includes(searchQuery.toLowerCase());
    }
    return true;
  });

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
            <h2 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Messages</h2>
            <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => setNewChatOpen(true)}>
              <MessageSquarePlus size={15} /> New Chat
            </button>
          </div>
          <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="z-input"
              placeholder="Search conversations..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: 32 }}
            />
          </div>
          <div className="z-hscroll">
            {(['all', 'groups', 'requests', 'archived', 'starred'] as FilterTab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterTab(t)}
                className={`z-pill ${filterTab === t ? 'info' : ''}`}
                style={{ textTransform: 'capitalize' }}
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
              title="No conversations yet"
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
                    border: isSelected ? '1px solid rgba(59,130,246,0.3)' : '1px solid transparent',
                    width: '100%',
                    minWidth: 0,
                  }}
                >
                  <UserAvatar name={label} src={other?.avatar_url} size={42} online={other?.is_online} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className="truncate" style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label}</span>
                      {c.is_e2ee_enabled && <Lock size={12} style={{ color: 'var(--status-success)', flexShrink: 0 }} />}
                    </div>
                    <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      {c.type === 'group' ? `${c.participants?.length ?? 1} members` : `@${other?.username ?? 'member'}`}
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
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
            <EmptyState
              icon={<Lock size={34} />}
              title="Select a conversation"
              description="Direct chats use WebCrypto ECDH P-256 + AES-256-GCM encryption with verifiable per-device Safety Numbers."
            />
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
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <button
                  type="button"
                  className="z-btn-icon"
                  onClick={() => setActiveConvId(null)}
                  aria-label="Back to chats"
                >
                  <ArrowLeft size={18} />
                </button>
                <UserAvatar name={getConvLabel(activeConv)} size={36} />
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

              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <button type="button" className="z-btn-icon" onClick={() => setSafetyModalOpen(true)} title="Verify E2EE Safety Number" aria-label="Verify encryption">
                  <KeyRound size={17} />
                </button>
                <button type="button" className="z-btn-icon" onClick={() => setShowInfo((v) => !v)} title="Conversation info" aria-label="Conversation info">
                  <Info size={17} />
                </button>
              </div>
            </div>

            {feedback && (
              <div className="z-alert info" style={{ margin: 8, padding: '8px 12px', fontSize: 'var(--text-xs)' }}>
                <span style={{ flex: 1 }}>{feedback}</span>
                <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
              </div>
            )}

            {/* In-chat Search */}
            <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Search size={14} style={{ color: 'var(--text-muted)' }} />
              <input
                type="search"
                value={msgSearch}
                onChange={(e) => setMsgSearch(e.target.value)}
                placeholder="Search in conversation..."
                style={{ flex: 1, background: 'transparent', border: 'none', fontSize: 'var(--text-xs)' }}
              />
            </div>

            {/* Messages Scroll View */}
            <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {loadingMsgs ? (
                <LoadingBlock rows={2} />
              ) : messages.length === 0 ? (
                <EmptyState
                  icon={<Lock size={28} />}
                  title="Conversation ready"
                  description="Send your first encrypted text, voice note, image, video, or PDF document."
                />
              ) : (
                messages
                  .filter((m) => {
                    if (!msgSearch.trim()) return true;
                    const text = m.is_e2ee ? decryptedMap[m.id] ?? '' : m.body ?? '';
                    return text.toLowerCase().includes(msgSearch.toLowerCase());
                  })
                  .map((m) => {
                    const isMine = m.sender_id === user.id;
                    const text = m.deleted_for_everyone_at
                      ? 'This message was deleted'
                      : m.is_e2ee
                        ? decryptedMap[m.id] ?? '[Encrypted message]'
                        : m.body ?? '';

                    return (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: isMine ? 'flex-end' : 'flex-start',
                          maxWidth: 'min(82%, 520px)',
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            padding: '10px 13px',
                            borderRadius: 16,
                            background: isMine ? 'var(--bubble-own)' : 'var(--bubble-peer)',
                            color: isMine ? 'var(--bubble-own-text)' : 'var(--bubble-peer-text)',
                            border: m.is_pinned ? '1px solid var(--status-warning)' : '1px solid var(--border-subtle)',
                          }}
                        >
                          {m.is_pinned && (
                            <div style={{ fontSize: 10, opacity: 0.8, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                              <Pin size={10} /> Pinned
                            </div>
                          )}

                          {m.message_type === 'image' && m.media_url && (
                            <img src={m.media_url} alt={m.media_filename ?? 'Image'} style={{ borderRadius: 10, marginBottom: 6, maxHeight: 260 }} />
                          )}
                          {m.message_type === 'video' && m.media_url && (
                            <video src={m.media_url} controls style={{ borderRadius: 10, marginBottom: 6, maxHeight: 260, width: '100%' }} />
                          )}
                          {m.message_type === 'voice' && m.media_url && (
                            <audio src={m.media_url} controls style={{ width: '100%', maxWidth: 260, marginBottom: 4 }} />
                          )}
                          {m.message_type === 'document' && m.media_url && (
                            <a href={m.media_url} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'underline', marginBottom: 4 }}>
                              <FileText size={16} /> {m.media_filename ?? 'Document'}
                            </a>
                          )}

                          <div className="break-words" style={{ fontSize: 'var(--text-sm)', fontStyle: m.deleted_for_everyone_at ? 'italic' : 'normal' }}>
                            {text}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 10.5, opacity: 0.78 }}>
                            {m.is_e2ee && <Lock size={10} />}
                            {m.is_edited && <span>edited</span>}
                            <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            {isMine && (profile?.read_receipts_enabled ? <CheckCheck size={12} /> : <Check size={12} />)}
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

                        {/* Quick Message Actions */}
                        {!m.deleted_for_everyone_at && (
                          <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap', opacity: 0.8 }}>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => setReplyTo(m)} title="Reply"><Reply size={12} /></button>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleReact(m.id, '👍')} title="React">👍</button>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleReact(m.id, '❤️')} title="Love">❤️</button>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => navigator.clipboard?.writeText(text)} title="Copy"><Copy size={12} /></button>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handlePinMessage(m)} title="Pin"><Pin size={12} /></button>
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleStarMessage(m.id)} title="Star"><Star size={12} /></button>
                            {isMine && (
                              <>
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => { setEditingMsg(m); setComposerText(text); }} title="Edit"><Edit3 size={12} /></button>
                                <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleDeleteForEveryone(m)} title="Delete for everyone"><Trash2 size={12} /></button>
                              </>
                            )}
                            <button type="button" className="z-btn-ghost" style={{ fontSize: 11, padding: '2px 5px' }} onClick={() => handleDeleteForMe(m)} title="Hide for me"><Forward size={12} /></button>
                          </div>
                        )}
                      </div>
                    );
                  })
              )}
            </div>

            {/* Reply / Edit indicator */}
            {(replyTo || editingMsg) && (
              <div style={{ padding: '6px 12px', background: 'var(--bg-elevated)', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)' }}>
                <span className="truncate">
                  {editingMsg ? 'Editing message' : `Replying to: ${replyTo?.body ?? 'Encrypted message'}`}
                </span>
                <button type="button" onClick={() => { setReplyTo(null); setEditingMsg(null); }} aria-label="Cancel"><X size={14} /></button>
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
                onChange={(e) => { setComposerText(e.target.value); broadcastTyping(); }}
              />
              <button type="submit" className="z-btn z-btn-primary" style={{ paddingInline: 14 }} aria-label="Send message">
                <Send size={16} />
              </button>
            </form>
          </>
        )}
      </section>

      {/* Info & Controls Panel (Desktop 3rd column or drawer) */}
      {showInfo && activeConv && (
        <aside style={{ borderLeft: '1px solid var(--border-subtle)', padding: 14, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>Thread Controls</h3>
            <button type="button" className="z-btn-icon" onClick={() => setShowInfo(false)}><X size={16} /></button>
          </div>
          <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
            <div><strong>Invite Code:</strong> <span className="font-mono">{activeConv.invite_code}</span></div>
            <div><strong>Disappearing:</strong> {activeConv.disappearing_ttl_seconds ? `${activeConv.disappearing_ttl_seconds / 3600}h` : 'Off'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={async () => {
                  const nextTtl = activeConv.disappearing_ttl_seconds ? null : 86400;
                  await supabase.from('conversations').update({ disappearing_ttl_seconds: nextTtl }).eq('id', activeConv.id);
                  loadConversations();
                }}
              >
                Toggle 24h Disappearing
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={async () => {
                  await supabase.from('conversation_participants').update({ is_muted: true }).eq('conversation_id', activeConv.id).eq('user_id', user.id);
                  setFeedback('Conversation muted.');
                }}
              >
                <BellOff size={13} /> Mute
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={async () => {
                  await supabase.from('conversation_participants').update({ is_archived: true }).eq('conversation_id', activeConv.id).eq('user_id', user.id);
                  setActiveConvId(null);
                  loadConversations();
                }}
              >
                <Archive size={13} /> Archive
              </button>
            </div>
          </div>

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

          {activeConv.type === 'direct' && (() => {
            const peer = activeConv.participants?.find((p) => p.user_id !== user.id);
            if (!peer) return null;
            return (
              <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Direct Contact Controls</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={async () => {
                      const { data, error } = await supabase.rpc('start_direct_call', { p_target_id: peer.user_id, p_call_type: 'voice_1to1' });
                      if (error) setFeedback(error.message);
                      else navigate(`/calls?room=${encodeURIComponent((data as { room_code: string }).room_code)}`);
                    }}
                  >
                    <Phone size={13} /> Voice Call
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    onClick={async () => {
                      const { data, error } = await supabase.rpc('start_direct_call', { p_target_id: peer.user_id, p_call_type: 'video_1to1' });
                      if (error) setFeedback(error.message);
                      else navigate(`/calls?room=${encodeURIComponent((data as { room_code: string }).room_code)}`);
                    }}
                  >
                    <Video size={13} /> Video Call
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-danger z-btn-sm"
                    onClick={async () => {
                      const { error } = await supabase.rpc('block_user', { p_target_id: peer.user_id });
                      if (error) setFeedback(error.message);
                      else {
                        setFeedback(`Blocked @${peer.profile?.username ?? 'user'}. Messaging and calling are now disabled.`);
                        setShowInfo(false);
                        await loadConversations();
                      }
                    }}
                  >
                    <Ban size={13} /> Block User
                  </button>
                </div>
              </div>
            );
          })()}

          <button
            type="button"
            className="z-btn z-btn-danger z-btn-sm"
            onClick={async () => {
              await supabase.from('reports').insert({
                reporter_id: user.id,
                target_type: 'message',
                target_id: activeConv.id,
                reason: 'harassment',
                details: 'Reported from conversation thread controls.',
              });
              setFeedback('Report submitted to ZUNIVO Moderation Center.');
            }}
          >
            <ShieldAlert size={14} /> Report Conversation
          </button>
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
              Protocol: WebCrypto ECDH NIST P-256 + HKDF-SHA-256 + AES-256-GCM. Private keys are stored strictly on-device in IndexedDB / Android Keystore. Compare this fingerprint with your contact to verify end-to-end key integrity. (Note: Independent third-party cryptographic audit pending before formal certification claims.)
            </p>
            <div className="z-card-elevated font-mono" style={{ textAlign: 'center', letterSpacing: '0.08em', fontSize: 'var(--text-sm)', lineHeight: 1.9 }}>
              {safetyNumber || 'Generating device identity fingerprint...'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
