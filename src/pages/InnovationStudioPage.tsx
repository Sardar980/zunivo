import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Ban,
  BookOpen,
  Brain,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Globe,
  Laptop,
  Lock,
  Mic,
  MicOff,
  PenTool,
  Plus,
  QrCode,
  Search,
  Send,
  Share2,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import {
  isWebSpeechRecognitionSupported,
  speakTranslatedText,
  SUPPORTED_LANGUAGES,
  translateTextLive,
} from '../lib/languageBridge';
import { ACCENT_THEMES } from '../lib/wallpapers';
import { BrandFooter } from '../components/BrandMark';
import { CollaborationCanvas } from '../components/CollaborationCanvas';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type {
  AccentTheme,
  AiMemoryEntry,
  CollabBoard,
  DeviceShareDrop,
  DigitalCardConfig,
  EventQaItem,
  EventRsvp,
  LifeTimelineEntry,
  MeetingNoteRecord,
  PersonalReminder,
  ScheduledMessage,
  SecurityAuditEvent,
  UserDeviceRecord,
} from '../types/database';

export type InnovationTab =
  | 'language'
  | 'memory'
  | 'canvas'
  | 'capsule'
  | 'meetings'
  | 'identity'
  | 'events'
  | 'timeline'
  | 'sharehub'
  | 'privacy'
  | 'reminders';

const MODULE_DIRECTORY: Array<{ id: InnovationTab; label: string; badge: string; desc: string }> = [
  { id: 'language', label: 'Live Language Bridge', badge: '12+ Langs', desc: 'Multilingual text translation & live Web Speech captions' },
  { id: 'memory', label: 'ZUNIVO AI Memory', badge: 'Opt-In', desc: 'Inspect, edit & delete personal context you explicitly save' },
  { id: 'canvas', label: 'Collaboration Canvas', badge: 'Realtime', desc: 'Shared whiteboard with pen, shapes, sticky notes & PNG export' },
  { id: 'capsule', label: 'Time Capsule 2.0', badge: 'Scheduled', desc: 'Schedule future notes, media & messages with timezone tracking' },
  { id: 'meetings', label: 'AI Meeting Intelligence', badge: 'Consent', desc: 'Consent-gated live transcripts, summaries, actions & decisions' },
  { id: 'identity', label: 'Digital Identity Card', badge: 'QR Studio', desc: 'Customizable QR identity card & selective field sharing' },
  { id: 'events', label: 'Live Social Events', badge: 'RSVP + Q&A', desc: 'Community events with live RSVPs and attendee Q&A' },
  { id: 'timeline', label: 'Life Timeline', badge: 'Private', desc: 'Owner-only personal milestones, memories & photo moments' },
  { id: 'sharehub', label: 'Universal Share Hub', badge: 'Cross-Device', desc: 'Send notes, links & files across your linked ZUNIVO devices' },
  { id: 'privacy', label: 'Privacy Control Room', badge: 'Security', desc: 'Unified sessions, linked devices, audit log & privacy switches' },
  { id: 'reminders', label: 'Personal Reminders', badge: 'Tasks', desc: 'Private reminders, due times & priority checklist' },
];

export const InnovationStudioPage: React.FC<{ initialTab?: InnovationTab }> = ({ initialTab = 'language' }) => {
  const { user, profile, deviceId, refreshProfile, signOutAllDevices } = useAuth();
  const [tab, setTab] = useState<InnovationTab>(initialTab);
  const [moduleSearch, setModuleSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  // 1. Live Language Bridge
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState(profile?.preferred_language || 'ur');
  const [translateInput, setTranslateInput] = useState('');
  const [translatedOutput, setTranslatedOutput] = useState('');
  const [translating, setTranslating] = useState(false);
  const [captionActive, setCaptionActive] = useState(false);
  const [liveCaptionText, setLiveCaptionText] = useState('');
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // 2. ZUNIVO AI Memory (strictly opt-in)
  const [memoryOptIn, setMemoryOptIn] = useState(Boolean(profile?.ai_memory_opt_in));
  const [memories, setMemories] = useState<AiMemoryEntry[]>([]);
  const [memTitle, setMemTitle] = useState('');
  const [memCategory, setMemCategory] = useState<AiMemoryEntry['category']>('preference');
  const [memContent, setMemContent] = useState('');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);

  // 3. Live Collaboration Canvas
  const [boards, setBoards] = useState<CollabBoard[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [newCanvasTitle, setNewCanvasTitle] = useState('');

  // 4. Time Capsule 2.0
  const [capsules, setCapsules] = useState<Array<ScheduledMessage & { recipient_mode?: string; title?: string | null; timezone_name?: string; media_url?: string | null; media_type?: string | null }>>([]);
  const [capTitle, setCapTitle] = useState('');
  const [capBody, setCapBody] = useState('');
  const [capWhen, setCapWhen] = useState('');
  const [capFile, setCapFile] = useState<File | null>(null);
  const localTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  // 5. AI Meeting Intelligence
  const [meetingNotes, setMeetingNotes] = useState<MeetingNoteRecord[]>([]);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteConsent, setNoteConsent] = useState(false);
  const [noteTranscript, setNoteTranscript] = useState('');
  const [noteSummary, setNoteSummary] = useState('');
  const [noteActionInput, setNoteActionInput] = useState('');
  const [noteDecisionInput, setNoteDecisionInput] = useState('');
  const [noteSearch, setNoteSearch] = useState('');

  // 6. ZUNIVO Digital Identity Card
  const [cardConfig, setCardConfig] = useState<DigitalCardConfig>({
    showBio: true,
    showUid: true,
    showVerified: true,
    accent: 'cobalt',
    tagline: '',
  });
  const [savingCard, setSavingCard] = useState(false);

  // 7. Live Social Events
  const [events, setEvents] = useState<Array<{ id: string; title: string; description: string | null; starts_at: string; location_or_link: string | null }>>([]);
  const [rsvps, setRsvps] = useState<EventRsvp[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventQa, setEventQa] = useState<EventQaItem[]>([]);
  const [qaQuestion, setQaQuestion] = useState('');

  // 8. Life Timeline
  const [timeline, setTimeline] = useState<LifeTimelineEntry[]>([]);
  const [tlTitle, setTlTitle] = useState('');
  const [tlDate, setTlDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tlCategory, setTlCategory] = useState<LifeTimelineEntry['category']>('milestone');
  const [tlMood, setTlMood] = useState('Grateful');
  const [tlBody, setTlBody] = useState('');
  const [tlFile, setTlFile] = useState<File | null>(null);

  // 9. Universal Share Hub
  const [drops, setDrops] = useState<DeviceShareDrop[]>([]);
  const [myDevices, setMyDevices] = useState<UserDeviceRecord[]>([]);
  const [dropTitle, setDropTitle] = useState('');
  const [dropType, setDropType] = useState<DeviceShareDrop['item_type']>('note');
  const [dropContent, setDropContent] = useState('');
  const [dropTargetDevice, setDropTargetDevice] = useState('');
  const [dropFile, setDropFile] = useState<File | null>(null);

  // 10. Privacy Control Room
  const [auditEvents, setAuditEvents] = useState<SecurityAuditEvent[]>([]);
  const [privacyStats, setPrivacyStats] = useState({ sessions: 0, blocked: 0 });

  // 11. Personal Reminders
  const [reminders, setReminders] = useState<PersonalReminder[]>([]);
  const [remTitle, setRemTitle] = useState('');
  const [remDue, setRemDue] = useState('');
  const [remPriority, setRemPriority] = useState<PersonalReminder['priority']>('normal');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (profile) {
      setMemoryOptIn(Boolean(profile.ai_memory_opt_in));
      if (profile.preferred_language) setTargetLang(profile.preferred_language);
      if (profile.digital_card_config) {
        setCardConfig({
          showBio: profile.digital_card_config.showBio ?? true,
          showUid: profile.digital_card_config.showUid ?? true,
          showVerified: profile.digital_card_config.showVerified ?? true,
          accent: profile.digital_card_config.accent ?? 'cobalt',
          tagline: profile.digital_card_config.tagline ?? '',
        });
      }
    }
  }, [profile]);

  const logSecurityEvent = useCallback(
    async (eventType: string, summary: string) => {
      if (!user?.id) return;
      await supabase.from('security_audit_events').insert({
        user_id: user.id,
        event_type: eventType,
        summary,
        device_label: navigator.userAgent.slice(0, 80),
      });
    },
    [user?.id],
  );

  const loadAll = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [
      memRes,
      boardRes,
      capRes,
      noteRes,
      evRes,
      rsvpRes,
      tlRes,
      dropRes,
      devRes,
      auditRes,
      sessCount,
      blockCount,
      remRes,
    ] = await Promise.all([
      supabase.from('ai_memory_entries').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }),
      supabase.from('collab_boards').select('*').order('updated_at', { ascending: false }).limit(20),
      supabase.from('scheduled_messages').select('*').eq('sender_id', user.id).order('scheduled_for', { ascending: true }),
      supabase.from('meeting_notes').select('*').order('updated_at', { ascending: false }).limit(30),
      supabase.from('community_events').select('id,title,description,starts_at,location_or_link').order('starts_at', { ascending: true }).limit(20),
      supabase.from('event_rsvps').select('*'),
      supabase.from('life_timeline_entries').select('*').eq('user_id', user.id).order('milestone_date', { ascending: false }),
      supabase.from('device_share_drops').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(30),
      supabase.from('user_devices').select('*').eq('user_id', user.id).is('revoked_at', null).order('last_active_at', { ascending: false }),
      supabase.from('security_audit_events').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(30),
      supabase.from('user_sessions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).is('revoked_at', null),
      supabase.from('user_blocks').select('id', { count: 'exact', head: true }).eq('blocker_id', user.id),
      supabase.from('personal_reminders').select('*').eq('user_id', user.id).order('due_at', { ascending: true, nullsFirst: false }),
    ]);

    setMemories((memRes.data ?? []) as AiMemoryEntry[]);
    const loadedBoards = (boardRes.data ?? []) as unknown as CollabBoard[];
    setBoards(loadedBoards);
    if (!activeBoardId && loadedBoards[0]) setActiveBoardId(loadedBoards[0].id);
    setCapsules((capRes.data ?? []) as unknown as Array<ScheduledMessage & { recipient_mode?: string; title?: string | null; timezone_name?: string; media_url?: string | null; media_type?: string | null }>);
    setMeetingNotes((noteRes.data ?? []) as unknown as MeetingNoteRecord[]);
    const loadedEvents = (evRes.data ?? []) as Array<{ id: string; title: string; description: string | null; starts_at: string; location_or_link: string | null }>;
    setEvents(loadedEvents);
    if (!selectedEventId && loadedEvents[0]) setSelectedEventId(loadedEvents[0].id);
    setRsvps((rsvpRes.data ?? []) as EventRsvp[]);
    setTimeline((tlRes.data ?? []) as LifeTimelineEntry[]);
    setDrops((dropRes.data ?? []) as DeviceShareDrop[]);
    setMyDevices((devRes.data ?? []) as UserDeviceRecord[]);
    setAuditEvents((auditRes.data ?? []) as SecurityAuditEvent[]);
    setPrivacyStats({ sessions: sessCount.count ?? 0, blocked: blockCount.count ?? 0 });
    setReminders((remRes.data ?? []) as PersonalReminder[]);
    setLoading(false);
  }, [user?.id, activeBoardId, selectedEventId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Realtime Universal Share Hub updates across linked devices
  useEffect(() => {
    if (!user?.id) return;
    const ch = supabase
      .channel(`share-drops:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'device_share_drops', filter: `user_id=eq.${user.id}` }, () => {
        void loadAll();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, loadAll]);

  // Load Event Q&A when an event is selected
  useEffect(() => {
    if (!selectedEventId) {
      setEventQa([]);
      return;
    }
    void supabase
      .from('event_qa')
      .select('*')
      .eq('event_id', selectedEventId)
      .order('created_at', { ascending: false })
      .then(({ data }) => setEventQa((data ?? []) as EventQaItem[]));
  }, [selectedEventId]);

  // Clean up speech recognition on unmount
  useEffect(() => () => recognitionRef.current?.stop(), []);

  // --- Handlers ---
  const handleTranslate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTranslating(true);
    setFeedback(null);
    const res = await translateTextLive(translateInput, targetLang, sourceLang);
    setTranslating(false);
    if (res.ok && res.translatedText) {
      setTranslatedOutput(res.translatedText);
      setFeedback({ type: 'success', text: `Translated via ${res.provider}.` });
    } else {
      setTranslatedOutput('');
      setFeedback({ type: 'info', text: res.notice ?? 'Translation unavailable.' });
    }
  };

  const toggleLiveCaptions = () => {
    if (captionActive) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setCaptionActive(false);
      return;
    }
    if (!isWebSpeechRecognitionSupported()) {
      setFeedback({ type: 'info', text: 'Live speech recognition is not supported by this browser/WebView.' });
      return;
    }
    const w = window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = SUPPORTED_LANGUAGES.find((l) => l.code === sourceLang)?.speechLocale || 'en-US';
    rec.onresult = (ev) => {
      let full = '';
      for (let i = 0; i < ev.results.length; i++) full += `${ev.results[i][0].transcript} `;
      setLiveCaptionText(full.trim());
    };
    rec.onerror = () => setCaptionActive(false);
    rec.onend = () => setCaptionActive(false);
    rec.start();
    recognitionRef.current = rec;
    setCaptionActive(true);
  };

  const handleToggleMemoryOptIn = async () => {
    if (!user?.id) return;
    const next = !memoryOptIn;
    setMemoryOptIn(next);
    await supabase.from('profiles').update({ ai_memory_opt_in: next }).eq('id', user.id);
    await logSecurityEvent('ai_memory_toggle', next ? 'Enabled opt-in ZUNIVO AI Memory' : 'Disabled ZUNIVO AI Memory');
    await refreshProfile();
    setFeedback({ type: 'success', text: next ? 'Opt-in AI Memory enabled. Only items you save are stored.' : 'AI Memory disabled.' });
  };

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !memTitle.trim() || !memContent.trim()) return;
    if (!memoryOptIn) {
      setFeedback({ type: 'danger', text: 'Enable Opt-In AI Memory first before saving a memory entry.' });
      return;
    }
    if (editingMemoryId) {
      const { error } = await supabase
        .from('ai_memory_entries')
        .update({ title: memTitle.trim(), category: memCategory, content: memContent.trim(), updated_at: new Date().toISOString() })
        .eq('id', editingMemoryId)
        .eq('user_id', user.id);
      if (error) setFeedback({ type: 'danger', text: error.message });
      else setFeedback({ type: 'success', text: 'AI Memory entry updated.' });
      setEditingMemoryId(null);
    } else {
      const { error } = await supabase.from('ai_memory_entries').insert({
        user_id: user.id,
        category: memCategory,
        title: memTitle.trim(),
        content: memContent.trim(),
        source: 'manual',
      });
      if (error) setFeedback({ type: 'danger', text: error.message });
      else setFeedback({ type: 'success', text: 'Saved to your personal AI Memory.' });
    }
    setMemTitle('');
    setMemContent('');
    void loadAll();
  };

  const handleCreateCanvasBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !newCanvasTitle.trim()) return;
    const { data, error } = await supabase
      .from('collab_boards')
      .insert({ owner_id: user.id, title: newCanvasTitle.trim(), board_type: 'note', collaborator_ids: [] })
      .select('*')
      .single();
    if (error || !data) {
      setFeedback({ type: 'danger', text: error?.message ?? 'Could not create canvas.' });
      return;
    }
    setNewCanvasTitle('');
    setActiveBoardId(data.id);
    setFeedback({ type: 'success', text: `Live Canvas "${data.title}" ready.` });
    void loadAll();
  };

  const handleCreateCapsule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !capBody.trim() || !capWhen) return;
    const dt = new Date(capWhen);
    if (Number.isNaN(dt.getTime()) || dt.getTime() < Date.now() + 60_000) {
      setFeedback({ type: 'danger', text: 'Select a future date & time at least 1 minute from now.' });
      return;
    }
    let mediaUrl: string | null = null;
    let mediaType: string | null = null;
    if (capFile) {
      const path = `${user.id}/capsule_${Date.now()}_${capFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('vault').upload(path, capFile);
      if (upErr) {
        setFeedback({ type: 'danger', text: `Capsule attachment upload failed: ${upErr.message}` });
        return;
      }
      mediaUrl = path;
      mediaType = capFile.type || 'application/octet-stream';
    }
    const { error } = await supabase.from('scheduled_messages').insert({
      sender_id: user.id,
      conversation_id: null,
      recipient_mode: 'self_note',
      title: capTitle.trim() || 'Personal Time Capsule',
      body: capBody.trim(),
      scheduled_for: dt.toISOString(),
      timezone_name: localTz,
      media_url: mediaUrl,
      media_type: mediaType,
      status: 'pending',
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setCapTitle('');
    setCapBody('');
    setCapWhen('');
    setCapFile(null);
    setFeedback({ type: 'success', text: `Time Capsule sealed for ${dt.toLocaleString()} (${localTz}).` });
    void loadAll();
  };

  const handleSaveMeetingNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !noteTitle.trim()) return;
    if (noteTranscript.trim() && !noteConsent) {
      setFeedback({ type: 'danger', text: 'Participant consent must be explicitly confirmed before saving a meeting transcript.' });
      return;
    }
    const actions = noteActionInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((text) => ({ text, done: false }));
    const decisions = noteDecisionInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const { error } = await supabase.from('meeting_notes').insert({
      owner_id: user.id,
      title: noteTitle.trim(),
      participant_consent_confirmed: noteConsent,
      transcript: noteConsent ? noteTranscript.trim() : '',
      summary: noteSummary.trim(),
      action_items: actions,
      decisions,
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setNoteTitle('');
    setNoteTranscript('');
    setNoteSummary('');
    setNoteActionInput('');
    setNoteDecisionInput('');
    setNoteConsent(false);
    setFeedback({ type: 'success', text: 'Meeting Intelligence note saved securely.' });
    void loadAll();
  };

  const handleSaveIdentityCard = async () => {
    if (!user?.id) return;
    setSavingCard(true);
    const { error } = await supabase
      .from('profiles')
      .update({ digital_card_config: cardConfig })
      .eq('id', user.id);
    setSavingCard(false);
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      await refreshProfile();
      setFeedback({ type: 'success', text: 'ZUNIVO Digital Identity Card preferences saved.' });
    }
  };

  const handleRsvp = async (eventId: string, status: EventRsvp['status']) => {
    if (!user?.id) return;
    const { error } = await supabase.from('event_rsvps').upsert(
      { event_id: eventId, user_id: user.id, status, updated_at: new Date().toISOString() },
      { onConflict: 'event_id,user_id' },
    );
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setFeedback({ type: 'success', text: `RSVP updated to "${status.replace('_', ' ')}".` });
      void loadAll();
    }
  };

  const handlePostQa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !selectedEventId || qaQuestion.trim().length < 2) return;
    const { error } = await supabase.from('event_qa').insert({
      event_id: selectedEventId,
      author_id: user.id,
      question: qaQuestion.trim(),
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setQaQuestion('');
      const { data } = await supabase.from('event_qa').select('*').eq('event_id', selectedEventId).order('created_at', { ascending: false });
      setEventQa((data ?? []) as EventQaItem[]);
    }
  };

  const handleAddTimeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !tlTitle.trim()) return;
    let mediaUrl: string | null = null;
    if (tlFile) {
      const path = `${user.id}/timeline_${Date.now()}_${tlFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('vault').upload(path, tlFile);
      if (upErr) {
        setFeedback({ type: 'danger', text: `Memory photo upload failed: ${upErr.message}` });
        return;
      }
      mediaUrl = path;
    }
    const { error } = await supabase.from('life_timeline_entries').insert({
      user_id: user.id,
      title: tlTitle.trim(),
      body: tlBody.trim(),
      milestone_date: tlDate,
      category: tlCategory,
      mood: tlMood.trim() || null,
      media_url: mediaUrl,
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setTlTitle('');
      setTlBody('');
      setTlFile(null);
      setFeedback({ type: 'success', text: 'Private milestone added to your Life Timeline.' });
      void loadAll();
    }
  };

  const handleSendShareDrop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !dropTitle.trim()) return;
    let fileUrl: string | null = null;
    let mimeType: string | null = null;
    let sizeBytes: number | null = null;
    if (dropFile) {
      const path = `${user.id}/drop_${Date.now()}_${dropFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('vault').upload(path, dropFile);
      if (upErr) {
        setFeedback({ type: 'danger', text: `File drop upload failed: ${upErr.message}` });
        return;
      }
      fileUrl = path;
      mimeType = dropFile.type || 'application/octet-stream';
      sizeBytes = dropFile.size;
    }
    const { error } = await supabase.from('device_share_drops').insert({
      user_id: user.id,
      source_device_id: deviceId,
      target_device_id: dropTargetDevice || null,
      item_type: dropFile ? 'file' : dropType,
      title: dropTitle.trim(),
      content: dropContent.trim() || null,
      file_url: fileUrl,
      mime_type: mimeType,
      size_bytes: sizeBytes,
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setDropTitle('');
      setDropContent('');
      setDropFile(null);
      setFeedback({ type: 'success', text: 'Sent to your linked ZUNIVO devices in real time!' });
      void loadAll();
    }
  };

  const handleOpenPrivateVaultFile = async (storagePath: string) => {
    const { data, error } = await supabase.storage.from('vault').createSignedUrl(storagePath, 120);
    if (error || !data?.signedUrl) {
      setFeedback({ type: 'danger', text: 'Could not open private file link.' });
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !remTitle.trim()) return;
    const { error } = await supabase.from('personal_reminders').insert({
      user_id: user.id,
      title: remTitle.trim(),
      due_at: remDue ? new Date(remDue).toISOString() : null,
      priority: remPriority,
      status: 'pending',
    });
    if (error) setFeedback({ type: 'danger', text: error.message });
    else {
      setRemTitle('');
      setRemDue('');
      setFeedback({ type: 'success', text: 'Personal reminder saved.' });
      void loadAll();
    }
  };

  const filteredModules = MODULE_DIRECTORY.filter(
    (m) =>
      !moduleSearch.trim() ||
      m.label.toLowerCase().includes(moduleSearch.toLowerCase()) ||
      m.desc.toLowerCase().includes(moduleSearch.toLowerCase()),
  );

  const filteredNotes = meetingNotes.filter(
    (n) =>
      !noteSearch.trim() ||
      n.title.toLowerCase().includes(noteSearch.toLowerCase()) ||
      n.summary.toLowerCase().includes(noteSearch.toLowerCase()) ||
      n.transcript.toLowerCase().includes(noteSearch.toLowerCase()),
  );

  if (!user) {
    return (
      <div style={{ maxWidth: 980, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PermissionDeniedState
          title="Sign in to unlock ZUNIVO v4.0.0 Innovation Studio"
          description="Access Live Language Bridge, Opt-In AI Memory, Live Collaboration Canvas, Time Capsule 2.0, AI Meeting Intelligence, Digital Identity Card, Live Social Events, Private Life Timeline, Universal Share Hub, and Privacy Control Room."
        />
        <BrandFooter />
      </div>
    );
  }

  const profileShareUrl = `${window.location.origin}/u/${encodeURIComponent(profile?.username || user.id)}`;
  const cardAccentObj = ACCENT_THEMES.find((a) => a.id === (cardConfig.accent || 'cobalt')) ?? ACCENT_THEMES[0];

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Flagship Innovation Studio Header + Live Module Search */}
      <div
        className="z-card"
        style={{
          background: 'linear-gradient(135deg, rgba(59,130,246,0.16) 0%, rgba(139,92,246,0.10) 55%, var(--bg-surface) 100%)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="z-pill info">ZUNIVO v4.0.0</span>
              <span className="z-pill success">10+ Innovation Modules</span>
            </div>
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginTop: 6 }}>
              ZUNIVO Innovation Studio
            </h2>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              Real, database-backed, RLS-protected AI, collaboration, cross-device continuity, and privacy modules.
            </p>
          </div>
          <div style={{ position: 'relative', minWidth: 210, flex: '0 1 260px' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
            <input
              className="z-input"
              style={{ paddingLeft: 30 }}
              placeholder="Find a module..."
              value={moduleSearch}
              onChange={(e) => setModuleSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="z-hscroll" style={{ gap: 6 }}>
          {filteredModules.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`z-btn z-btn-sm ${tab === m.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
              onClick={() => setTab(m.id)}
              style={{ flexShrink: 0 }}
            >
              <span>{m.label}</span>
              <span className="z-pill" style={{ fontSize: 9.5, padding: '1px 6px', opacity: 0.9 }}>{m.badge}</span>
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} style={{ fontSize: 'var(--text-xs)' }}>
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} style={{ marginLeft: 'auto' }} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {loading ? (
        <LoadingBlock rows={3} />
      ) : (
        <>
          {/* 1. LIVE LANGUAGE BRIDGE */}
          {tab === 'language' && (
            <div className="z-grid-2">
              <form onSubmit={handleTranslate} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Globe size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Live Language Bridge
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Translate messages across 12+ global languages via ZUNIVO&apos;s server-side AI gateway with zero client-side key exposure.
                </p>
                <div className="z-grid-2" style={{ gap: 8 }}>
                  <select className="z-select" value={sourceLang} onChange={(e) => setSourceLang(e.target.value)}>
                    <option value="auto">Auto-Detect Source</option>
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>{l.label}</option>
                    ))}
                  </select>
                  <select
                    className="z-select"
                    value={targetLang}
                    onChange={async (e) => {
                      setTargetLang(e.target.value);
                      await supabase.from('profiles').update({ preferred_language: e.target.value }).eq('id', user.id);
                    }}
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>To: {l.label}</option>
                    ))}
                  </select>
                </div>
                <textarea
                  className="z-textarea"
                  rows={4}
                  required
                  placeholder="Type or paste a message to translate..."
                  value={translateInput}
                  onChange={(e) => setTranslateInput(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={translating}>
                    <Sparkles size={14} /> {translating ? 'Translating...' : 'Translate Now'}
                  </button>
                  {translatedOutput && (
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      onClick={() => speakTranslatedText(translatedOutput, targetLang)}
                    >
                      <Volume2 size={14} /> Speak Audio
                    </button>
                  )}
                </div>
                {translatedOutput && (
                  <div className="z-card-elevated" style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                    <div style={{ fontSize: 11, color: 'var(--brand-cobalt-bright)', fontWeight: 700, marginBottom: 4 }}>Translation Output</div>
                    {translatedOutput}
                  </div>
                )}
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Mic size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Live Voice Captions &amp; Speech-to-Text
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Uses your device&apos;s on-browser Web Speech API to transcribe speech live without silently uploading audio. Send captured text straight into translation with one tap.
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`z-btn z-btn-sm ${captionActive ? 'z-btn-danger' : 'z-btn-primary'}`}
                    onClick={toggleLiveCaptions}
                  >
                    {captionActive ? <><MicOff size={14} /> Stop Captions</> : <><Mic size={14} /> Start Live Captions</>}
                  </button>
                  {liveCaptionText && (
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      onClick={() => setTranslateInput(liveCaptionText)}
                    >
                      Copy to Translator
                    </button>
                  )}
                </div>
                <div className="z-card-elevated" style={{ minHeight: 110, fontSize: 'var(--text-sm)', color: liveCaptionText ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                  {liveCaptionText || (captionActive ? 'Listening for speech...' : 'Live captions will appear here when started.')}
                </div>
              </div>
            </div>
          )}

          {/* 2. ZUNIVO AI MEMORY (STRICTLY OPT-IN) */}
          {tab === 'memory' && (
            <div className="z-grid-2">
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Brain size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> ZUNIVO AI Memory
                  </h3>
                  <button
                    type="button"
                    className={`z-btn z-btn-sm ${memoryOptIn ? 'z-btn-primary' : 'z-btn-secondary'}`}
                    onClick={() => void handleToggleMemoryOptIn()}
                  >
                    {memoryOptIn ? 'Opt-In Active' : 'Disabled (Opt-In Off)'}
                  </button>
                </div>
                <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>
                  <Lock size={15} style={{ flexShrink: 0 }} />
                  <span>
                    <strong>Zero Silent Harvesting:</strong> ZUNIVO never reads your private E2EE conversations to build memory. Only facts you explicitly save below are stored under owner-only RLS.
                  </span>
                </div>
                <form onSubmit={handleSaveMemory} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="z-grid-2" style={{ gap: 8 }}>
                    <input className="z-input" required placeholder="Memory title (e.g. Preferred Tone)" value={memTitle} onChange={(e) => setMemTitle(e.target.value)} />
                    <select className="z-select" value={memCategory} onChange={(e) => setMemCategory(e.target.value as AiMemoryEntry['category'])}>
                      <option value="preference">Preference</option>
                      <option value="project">Project</option>
                      <option value="goal">Goal</option>
                      <option value="contact_note">Contact Note</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <textarea className="z-textarea" rows={3} required placeholder="What should your assistant remember?" value={memContent} onChange={(e) => setMemContent(e.target.value)} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={!memoryOptIn}>
                      <Plus size={14} /> {editingMemoryId ? 'Save Changes' : 'Save Memory Entry'}
                    </button>
                    {editingMemoryId && (
                      <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => { setEditingMemoryId(null); setMemTitle(''); setMemContent(''); }}>
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>Saved Personal Memory ({memories.length})</h3>
                {memories.length === 0 ? (
                  <EmptyState icon={<Brain size={24} />} title="No saved memories" description="Enable opt-in above and save explicit preferences or goals you want ZUNIVO AI to remember." />
                ) : (
                  memories.map((m) => (
                    <div key={m.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{m.title}</strong>
                        <span className="z-pill" style={{ fontSize: 10 }}>{m.category}</span>
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{m.content}</div>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          onClick={() => {
                            setEditingMemoryId(m.id);
                            setMemTitle(m.title);
                            setMemCategory(m.category);
                            setMemContent(m.content);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          style={{ color: 'var(--status-danger)' }}
                          onClick={async () => {
                            await supabase.from('ai_memory_entries').delete().eq('id', m.id);
                            void loadAll();
                          }}
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 3. LIVE COLLABORATION CANVAS */}
          {tab === 'canvas' && (
            <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <PenTool size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Live Collaboration Canvas
                </h3>
                <form onSubmit={handleCreateCanvasBoard} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input className="z-input" style={{ width: 210 }} placeholder="New whiteboard title..." value={newCanvasTitle} onChange={(e) => setNewCanvasTitle(e.target.value)} />
                  <button type="submit" className="z-btn z-btn-primary z-btn-sm"><Plus size={14} /> New Canvas</button>
                </form>
              </div>
              {boards.length > 0 && (
                <div className="z-hscroll" style={{ gap: 6 }}>
                  {boards.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`z-btn z-btn-sm ${activeBoardId === b.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                      onClick={() => setActiveBoardId(b.id)}
                    >
                      {b.title}
                    </button>
                  ))}
                </div>
              )}
              {activeBoardId ? (
                <CollaborationCanvas
                  boardId={activeBoardId}
                  boardTitle={boards.find((b) => b.id === activeBoardId)?.title ?? 'board'}
                />
              ) : (
                <EmptyState icon={<PenTool size={24} />} title="Create your first Canvas" description="Create a board above to draw freehand, drop shapes & sticky notes, sync in real time, and export PNG." />
              )}
            </div>
          )}

          {/* 4. TIME CAPSULE 2.0 */}
          {tab === 'capsule' && (
            <div className="z-grid-2">
              <form onSubmit={handleCreateCapsule} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Clock size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Time Capsule 2.0
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Seal personal future notes or media capsules (timezone: <strong>{localTz}</strong>), or schedule chat messages inside any conversation.
                </p>
                <input className="z-input" placeholder="Capsule title (e.g. Letter to Future Me)" value={capTitle} onChange={(e) => setCapTitle(e.target.value)} />
                <textarea className="z-textarea" rows={3} required placeholder="Write your message or reflection..." value={capBody} onChange={(e) => setCapBody(e.target.value)} />
                <input type="datetime-local" className="z-input" required value={capWhen} onChange={(e) => setCapWhen(e.target.value)} />
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ alignSelf: 'flex-start' }}>
                  <Upload size={13} /> {capFile ? capFile.name : 'Attach Photo / Video / Document (Optional)'}
                  <input type="file" hidden onChange={(e) => setCapFile(e.target.files?.[0] ?? null)} />
                </label>
                <button type="submit" className="z-btn z-btn-primary"><Clock size={14} /> Seal Time Capsule</button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>My Scheduled Capsules ({capsules.length})</h3>
                {capsules.length === 0 ? (
                  <EmptyState icon={<Clock size={24} />} title="No Time Capsules yet" description="Seal a future personal note or schedule a message in any chat." />
                ) : (
                  capsules.map((c) => (
                    <div key={c.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{c.title || (c.conversation_id ? 'Scheduled Chat Message' : 'Personal Capsule')}</strong>
                        <span className={`z-pill ${c.status === 'sent' ? 'success' : c.status === 'cancelled' ? 'danger' : 'info'}`}>
                          {c.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{c.body}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Unlocks: {new Date(c.scheduled_for).toLocaleString()} ({c.timezone_name || 'UTC'})
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {c.media_url && (
                          <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleOpenPrivateVaultFile(c.media_url!)}>
                            Open Attachment
                          </button>
                        )}
                        {c.status === 'pending' && (
                          <button
                            type="button"
                            className="z-btn z-btn-ghost z-btn-sm"
                            style={{ color: 'var(--status-danger)' }}
                            onClick={async () => {
                              await supabase.from('scheduled_messages').update({ status: 'cancelled' }).eq('id', c.id);
                              void loadAll();
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 5. AI MEETING INTELLIGENCE */}
          {tab === 'meetings' && (
            <div className="z-grid-2">
              <form onSubmit={handleSaveMeetingNote} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileText size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> AI Meeting Intelligence
                </h3>
                <label className="z-card-elevated" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 'var(--text-xs)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={noteConsent} onChange={(e) => setNoteConsent(e.target.checked)} style={{ marginTop: 2 }} />
                  <span>
                    <strong>Mandatory Participant Consent:</strong> I confirm all participants explicitly consented to transcription &amp; meeting notes (enforced by database constraint).
                  </span>
                </label>
                <input className="z-input" required placeholder="Meeting title (e.g. Q1 Product Architecture Review)" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} />
                <textarea className="z-textarea" rows={3} placeholder="Summary of discussion..." value={noteSummary} onChange={(e) => setNoteSummary(e.target.value)} />
                <textarea className="z-textarea" rows={2} placeholder="Action items (one per line)..." value={noteActionInput} onChange={(e) => setNoteActionInput(e.target.value)} />
                <textarea className="z-textarea" rows={2} placeholder="Key decisions (one per line)..." value={noteDecisionInput} onChange={(e) => setNoteDecisionInput(e.target.value)} />
                <textarea
                  className="z-textarea"
                  rows={3}
                  disabled={!noteConsent}
                  placeholder={noteConsent ? 'Paste or dictate consented transcript...' : 'Check Participant Consent above to enable transcript storage'}
                  value={noteTranscript}
                  onChange={(e) => setNoteTranscript(e.target.value)}
                />
                <button type="submit" className="z-btn z-btn-primary"><CheckCircle2 size={14} /> Save Meeting Note</button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 className="font-display" style={{ fontWeight: 700 }}>Searchable Meeting Archive ({filteredNotes.length})</h3>
                  <input className="z-input" style={{ maxWidth: 200 }} placeholder="Search notes..." value={noteSearch} onChange={(e) => setNoteSearch(e.target.value)} />
                </div>
                {filteredNotes.length === 0 ? (
                  <EmptyState icon={<FileText size={24} />} title="No meeting notes yet" description="Save consented summaries, action items, decisions, and transcripts on the left." />
                ) : (
                  filteredNotes.map((n) => (
                    <div key={n.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{n.title}</strong>
                        <span className={`z-pill ${n.participant_consent_confirmed ? 'success' : ''}`} style={{ fontSize: 10 }}>
                          {n.participant_consent_confirmed ? 'Consent Verified' : 'Summary Only'}
                        </span>
                      </div>
                      {n.summary && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{n.summary}</div>}
                      {Array.isArray(n.action_items) && n.action_items.length > 0 && (
                        <div style={{ fontSize: 11.5 }}>
                          <strong>Action Items:</strong>
                          <ul style={{ paddingLeft: 16, marginTop: 2 }}>
                            {n.action_items.map((a, idx) => <li key={idx}>{a.text}</li>)}
                          </ul>
                        </div>
                      )}
                      {Array.isArray(n.decisions) && n.decisions.length > 0 && (
                        <div style={{ fontSize: 11.5, color: 'var(--status-success)' }}>
                          <strong>Decisions:</strong> {n.decisions.join(' • ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 6. ZUNIVO DIGITAL IDENTITY CARD */}
          {tab === 'identity' && profile && (
            <div className="z-grid-2">
              <div
                className="z-card"
                style={{
                  background: `linear-gradient(135deg, ${cardAccentObj.bubbleDark} 0%, #090d18 65%, #111827 100%)`,
                  color: '#f8fafc',
                  borderColor: cardAccentObj.bright,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: 12,
                  padding: 24,
                }}
              >
                <span className="z-pill info" style={{ letterSpacing: '0.1em' }}>ZUNIVO DIGITAL IDENTITY</span>
                <UserAvatar name={profile.display_name} src={profile.avatar_url} size={76} online />
                <div>
                  <div className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>
                    {profile.display_name} {cardConfig.showVerified && profile.is_verified ? '✓' : ''}
                  </div>
                  <div style={{ fontSize: 'var(--text-sm)', color: '#93c5fd' }}>@{profile.username}</div>
                  {cardConfig.showUid && (
                    <div className="font-mono" style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}>{profile.zunivo_uid}</div>
                  )}
                  {cardConfig.tagline && (
                    <div style={{ fontSize: 'var(--text-xs)', color: '#e2e8f0', marginTop: 6, fontStyle: 'italic' }}>
                      &ldquo;{cardConfig.tagline}&rdquo;
                    </div>
                  )}
                  {cardConfig.showBio && profile.bio && (
                    <div style={{ fontSize: 'var(--text-xs)', color: '#94a3b8', marginTop: 6, maxWidth: 320 }}>{profile.bio}</div>
                  )}
                </div>
                <div style={{ background: '#ffffff', padding: 12, borderRadius: 16 }}>
                  <QrCodeSvg value={profileShareUrl} size={156} />
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="z-btn z-btn-primary z-btn-sm"
                    onClick={() =>
                      void shareViaNativeSheet({
                        title: `${profile.display_name} on ZUNIVO`,
                        text: `Connect with @${profile.username} (${profile.zunivo_uid}) on ZUNIVO`,
                        url: profileShareUrl,
                      })
                    }
                  >
                    <Share2 size={14} /> Share Card
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.25)' }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(profileShareUrl);
                      setFeedback({ type: 'success', text: 'Digital Identity link copied!' });
                    }}
                  >
                    <Copy size={14} /> Copy Link
                  </button>
                </div>
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <QrCode size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Selective Identity Sharing Controls
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Choose exactly which public fields appear on your ZUNIVO Digital Identity Card. Email, phone number, and private data are NEVER included.
                </p>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
                  <input type="checkbox" checked={Boolean(cardConfig.showUid)} onChange={(e) => setCardConfig((c) => ({ ...c, showUid: e.target.checked }))} />
                  Show Permanent ZUNIVO ID ({profile.zunivo_uid})
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
                  <input type="checkbox" checked={Boolean(cardConfig.showBio)} onChange={(e) => setCardConfig((c) => ({ ...c, showBio: e.target.checked }))} />
                  Show Public Bio
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
                  <input type="checkbox" checked={Boolean(cardConfig.showVerified)} onChange={(e) => setCardConfig((c) => ({ ...c, showVerified: e.target.checked }))} />
                  Show Verification Badge
                </label>
                <div>
                  <label className="z-label">Custom Card Tagline</label>
                  <input
                    className="z-input"
                    maxLength={80}
                    placeholder="e.g. Founder • Building Global Connections"
                    value={cardConfig.tagline || ''}
                    onChange={(e) => setCardConfig((c) => ({ ...c, tagline: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="z-label">Card Accent Finish</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {ACCENT_THEMES.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className={`z-btn z-btn-sm ${cardConfig.accent === a.id ? 'z-btn-primary' : 'z-btn-secondary'}`}
                        onClick={() => setCardConfig((c) => ({ ...c, accent: a.id as AccentTheme }))}
                      >
                        {a.label.split(' ')[1] || a.label}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="button" className="z-btn z-btn-primary" disabled={savingCard} onClick={() => void handleSaveIdentityCard()}>
                  <Check size={14} /> {savingCard ? 'Saving...' : 'Save Digital Card Settings'}
                </button>
              </div>
            </div>
          )}

          {/* 7. LIVE SOCIAL EVENTS (RSVP + Q&A) */}
          {tab === 'events' && (
            <div className="z-grid-2">
              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Calendar size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Live Social Events ({events.length})
                  </h3>
                  <Link to="/communities" className="z-btn z-btn-secondary z-btn-sm">Schedule in Communities</Link>
                </div>
                {events.length === 0 ? (
                  <EmptyState icon={<Calendar size={24} />} title="No upcoming events" description="Create a community event inside Communities and manage RSVPs & Live Q&A right here." />
                ) : (
                  events.map((ev) => {
                    const goingCount = rsvps.filter((r) => r.event_id === ev.id && r.status === 'going').length;
                    const myRsvp = rsvps.find((r) => r.event_id === ev.id && r.user_id === user.id)?.status;
                    return (
                      <div
                        key={ev.id}
                        className="z-card-elevated"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          borderColor: selectedEventId === ev.id ? 'var(--brand-cobalt-bright)' : undefined,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <strong>{ev.title}</strong>
                          <span className="z-pill info">{goingCount} Going</span>
                        </div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                          {new Date(ev.starts_at).toLocaleString()} {ev.location_or_link ? `• ${ev.location_or_link}` : ''}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {(['going', 'interested', 'not_going'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              className={`z-btn z-btn-sm ${myRsvp === st ? 'z-btn-primary' : 'z-btn-secondary'}`}
                              onClick={() => void handleRsvp(ev.id, st)}
                            >
                              {st === 'going' ? 'Going' : st === 'interested' ? 'Interested' : 'Decline'}
                            </button>
                          ))}
                          <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setSelectedEventId(ev.id)}>
                            Open Q&amp;A
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>Live Event Q&amp;A ({eventQa.length})</h3>
                {selectedEventId ? (
                  <>
                    <form onSubmit={handlePostQa} style={{ display: 'flex', gap: 8 }}>
                      <input className="z-input" placeholder="Ask a question for the host..." value={qaQuestion} onChange={(e) => setQaQuestion(e.target.value)} />
                      <button type="submit" className="z-btn z-btn-primary z-btn-sm"><Send size={14} /></button>
                    </form>
                    {eventQa.length === 0 ? (
                      <EmptyState title="No questions yet" description="Be the first attendee to ask a live question." />
                    ) : (
                      eventQa.map((q) => (
                        <div key={q.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                          <strong>Q: {q.question}</strong>
                          {q.answer && <div style={{ color: 'var(--status-success)', marginTop: 4 }}>A: {q.answer}</div>}
                        </div>
                      ))
                    )}
                  </>
                ) : (
                  <EmptyState title="Select an event" description="Choose an event on the left to participate in Live Q&A." />
                )}
              </div>
            </div>
          )}

          {/* 8. LIFE TIMELINE (STRICTLY PRIVATE OWNER-ONLY) */}
          {tab === 'timeline' && (
            <div className="z-grid-2">
              <form onSubmit={handleAddTimeline} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <BookOpen size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Private Life Timeline
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Strictly private personal memories &amp; milestones stored under owner-only RLS. Photos are saved in your private vault bucket.
                </p>
                <input className="z-input" required placeholder="Milestone title" value={tlTitle} onChange={(e) => setTlTitle(e.target.value)} />
                <div className="z-grid-2" style={{ gap: 8 }}>
                  <input type="date" className="z-input" required value={tlDate} onChange={(e) => setTlDate(e.target.value)} />
                  <select className="z-select" value={tlCategory} onChange={(e) => setTlCategory(e.target.value as LifeTimelineEntry['category'])}>
                    <option value="milestone">Milestone</option>
                    <option value="memory">Memory</option>
                    <option value="photo">Photo Moment</option>
                    <option value="achievement">Achievement</option>
                    <option value="note">Personal Note</option>
                  </select>
                </div>
                <input className="z-input" placeholder="Mood (e.g. Grateful, Focused, Inspired)" value={tlMood} onChange={(e) => setTlMood(e.target.value)} />
                <textarea className="z-textarea" rows={3} placeholder="Capture the story behind this moment..." value={tlBody} onChange={(e) => setTlBody(e.target.value)} />
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ alignSelf: 'flex-start' }}>
                  <Upload size={13} /> {tlFile ? tlFile.name : 'Attach Private Photo (Optional)'}
                  <input type="file" accept="image/*" hidden onChange={(e) => setTlFile(e.target.files?.[0] ?? null)} />
                </label>
                <button type="submit" className="z-btn z-btn-primary"><Plus size={14} /> Add to Timeline</button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>My Milestones ({timeline.length})</h3>
                {timeline.length === 0 ? (
                  <EmptyState icon={<BookOpen size={24} />} title="Your private timeline is empty" description="Record milestones, achievements, and photo memories visible only to you." />
                ) : (
                  timeline.map((item) => (
                    <div key={item.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6, borderLeft: '3px solid var(--brand-cobalt-bright)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{item.title}</strong>
                        <span className="z-pill" style={{ fontSize: 10 }}>{item.milestone_date} • {item.category}</span>
                      </div>
                      {item.body && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{item.body}</div>}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.mood ? `Mood: ${item.mood}` : 'Private Entry'}</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {item.media_url && (
                            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => void handleOpenPrivateVaultFile(item.media_url!)}>
                              View Photo
                            </button>
                          )}
                          <button
                            type="button"
                            className="z-btn z-btn-ghost z-btn-sm"
                            style={{ color: 'var(--status-danger)' }}
                            onClick={async () => {
                              await supabase.from('life_timeline_entries').delete().eq('id', item.id);
                              void loadAll();
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 9. UNIVERSAL SHARE HUB (CROSS-DEVICE LINKED TRANSFERS) */}
          {tab === 'sharehub' && (
            <div className="z-grid-2">
              <form onSubmit={handleSendShareDrop} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Share2 size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Universal Cross-Device Share Hub
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  Beam notes, links, clipboard snippets, or private files directly between your Android phone and Laptop in real time.
                </p>
                <div className="z-grid-2" style={{ gap: 8 }}>
                  <select className="z-select" value={dropType} onChange={(e) => setDropType(e.target.value as DeviceShareDrop['item_type'])}>
                    <option value="note">Note / Snippet</option>
                    <option value="link">Web Link</option>
                    <option value="text">Clipboard Text</option>
                    <option value="file">Private File</option>
                  </select>
                  <select className="z-select" value={dropTargetDevice} onChange={(e) => setDropTargetDevice(e.target.value)}>
                    <option value="">All My Linked Devices ({myDevices.length})</option>
                    {myDevices.map((d) => (
                      <option key={d.id} value={d.id}>Target: {d.device_name} ({d.platform})</option>
                    ))}
                  </select>
                </div>
                <input className="z-input" required placeholder="Item title" value={dropTitle} onChange={(e) => setDropTitle(e.target.value)} />
                <textarea className="z-textarea" rows={3} placeholder="Paste link, note, or text to beam across devices..." value={dropContent} onChange={(e) => setDropContent(e.target.value)} />
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ alignSelf: 'flex-start' }}>
                  <Upload size={13} /> {dropFile ? dropFile.name : 'Attach File (Private Vault Storage)'}
                  <input type="file" hidden onChange={(e) => setDropFile(e.target.files?.[0] ?? null)} />
                </label>
                <button type="submit" className="z-btn z-btn-primary"><Send size={14} /> Beam to My Devices</button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>Device Transfer Inbox ({drops.length})</h3>
                {drops.length === 0 ? (
                  <EmptyState icon={<Laptop size={24} />} title="No cross-device drops yet" description="Beam a link, note, or file on the left and open it instantly on your linked Android or Laptop." />
                ) : (
                  drops.map((d) => (
                    <div key={d.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{d.title}</strong>
                        <span className="z-pill info" style={{ fontSize: 10 }}>{d.item_type}</span>
                      </div>
                      {d.content && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{d.content}</div>}
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {d.content && (
                          <button
                            type="button"
                            className="z-btn z-btn-secondary z-btn-sm"
                            onClick={() => {
                              void navigator.clipboard?.writeText(d.content!);
                              setFeedback({ type: 'success', text: 'Copied to clipboard!' });
                            }}
                          >
                            <Copy size={12} /> Copy
                          </button>
                        )}
                        {d.file_url && (
                          <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => void handleOpenPrivateVaultFile(d.file_url!)}>
                            Download File
                          </button>
                        )}
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          style={{ color: 'var(--status-danger)', marginLeft: 'auto' }}
                          onClick={async () => {
                            await supabase.from('device_share_drops').delete().eq('id', d.id);
                            void loadAll();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 10. PRIVACY CONTROL ROOM */}
          {tab === 'privacy' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="z-discover-grid">
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="z-pill success" style={{ alignSelf: 'flex-start', fontSize: 10 }}>E2EE v2</span>
                  <strong style={{ fontSize: 'var(--text-lg)' }}>{myDevices.length}</strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Active Authorized Devices</span>
                </div>
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="z-pill info" style={{ alignSelf: 'flex-start', fontSize: 10 }}>Sessions</span>
                  <strong style={{ fontSize: 'var(--text-lg)' }}>{privacyStats.sessions}</strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Active Login Sessions</span>
                </div>
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="z-pill warning" style={{ alignSelf: 'flex-start', fontSize: 10 }}>Protection</span>
                  <strong style={{ fontSize: 'var(--text-lg)' }}>{privacyStats.blocked}</strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Blocked Accounts</span>
                </div>
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="z-pill" style={{ alignSelf: 'flex-start', fontSize: 10 }}>AI Privacy</span>
                  <strong style={{ fontSize: 'var(--text-lg)' }}>{memoryOptIn ? 'Opt-In' : 'Off'}</strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Zero Silent Chat Reading</span>
                </div>
              </div>

              <div className="z-grid-2">
                <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Shield size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Privacy &amp; Account Protection Controls
                  </h3>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Link to="/devices" className="z-btn z-btn-primary z-btn-sm"><Laptop size={14} /> Manage Linked Devices</Link>
                    <Link to="/blocked" className="z-btn z-btn-secondary z-btn-sm"><Ban size={14} /> Blocked Users ({privacyStats.blocked})</Link>
                    <Link to="/settings" className="z-btn z-btn-secondary z-btn-sm"><Lock size={14} /> Full Privacy Settings</Link>
                    <button
                      type="button"
                      className="z-btn z-btn-danger z-btn-sm"
                      onClick={async () => {
                        await logSecurityEvent('sign_out_all', 'Signed out of all ZUNIVO devices from Privacy Control Room');
                        await signOutAllDevices();
                      }}
                    >
                      Sign Out All Devices
                    </button>
                  </div>
                </div>

                <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 className="font-display" style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Activity size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Security Activity Log ({auditEvents.length})
                  </h3>
                  {auditEvents.length === 0 ? (
                    <EmptyState title="No security events recorded yet" description="Privacy updates, AI Memory toggles, and session security events appear here." />
                  ) : (
                    auditEvents.map((ev) => (
                      <div key={ev.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                        <strong>{ev.summary}</strong>
                        <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                          {ev.event_type} • {new Date(ev.created_at).toLocaleString()}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 11. PERSONAL REMINDERS */}
          {tab === 'reminders' && (
            <div className="z-grid-2">
              <form onSubmit={handleAddReminder} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>Personal Productivity Reminders</h3>
                <input className="z-input" required placeholder="Reminder title..." value={remTitle} onChange={(e) => setRemTitle(e.target.value)} />
                <div className="z-grid-2" style={{ gap: 8 }}>
                  <input type="datetime-local" className="z-input" value={remDue} onChange={(e) => setRemDue(e.target.value)} />
                  <select className="z-select" value={remPriority} onChange={(e) => setRemPriority(e.target.value as PersonalReminder['priority'])}>
                    <option value="low">Low Priority</option>
                    <option value="normal">Normal Priority</option>
                    <option value="high">High Priority</option>
                  </select>
                </div>
                <button type="submit" className="z-btn z-btn-primary"><Plus size={14} /> Add Reminder</button>
              </form>

              <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="font-display" style={{ fontWeight: 700 }}>My Reminders ({reminders.length})</h3>
                {reminders.length === 0 ? (
                  <EmptyState title="All caught up" description="Add personal tasks and due reminders on the left." />
                ) : (
                  reminders.map((r) => (
                    <div key={r.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 'var(--text-xs)', textDecoration: r.status === 'done' ? 'line-through' : undefined }}>
                          {r.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {r.priority.toUpperCase()} {r.due_at ? `• Due ${new Date(r.due_at).toLocaleString()}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="z-btn z-btn-secondary z-btn-sm"
                          onClick={async () => {
                            await supabase
                              .from('personal_reminders')
                              .update({ status: r.status === 'done' ? 'pending' : 'done' })
                              .eq('id', r.id);
                            void loadAll();
                          }}
                        >
                          {r.status === 'done' ? 'Reopen' : 'Done'}
                        </button>
                        <button
                          type="button"
                          className="z-btn z-btn-ghost z-btn-sm"
                          style={{ color: 'var(--status-danger)' }}
                          onClick={async () => {
                            await supabase.from('personal_reminders').delete().eq('id', r.id);
                            void loadAll();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}

      <BrandFooter />
    </div>
  );
};
