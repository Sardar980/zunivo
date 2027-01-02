import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellOff,
  Check,
  CircleDot,
  Eye,
  Heart,
  Image,
  Lock,
  Plus,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Type,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { FriendsHubData, PublicProfile, Story } from '../types/database';

type StatusPrivacyMode = 'contacts' | 'contacts_except' | 'only_share_with';

interface StoryViewEntry {
  viewer_id: string;
  reaction: string | null;
  reply_text: string | null;
  viewed_at: string;
  profile?: PublicProfile;
}

const STORY_BG_PRESETS = [
  'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
  'linear-gradient(135deg, #111827 0%, #374151 100%)',
  'linear-gradient(135deg, #064e3b 0%, #0f766e 100%)',
  'linear-gradient(135deg, #1e1b4b 0%, #4338ca 100%)',
  'linear-gradient(135deg, #4c1d95 0%, #be185d 100%)',
  'linear-gradient(135deg, #7c2d12 0%, #d97706 100%)',
];

const QUICK_STORY_EMOJIS = ['❤️', '🔥', '😂', '👏', '🎉', '😮'];

export const StoriesPage: React.FC = () => {
  const { user } = useAuth();
  const [stories, setStories] = useState<Story[]>([]);
  const [viewedStoryIds, setViewedStoryIds] = useState<Set<string>>(new Set());
  const [mutedAuthorIds, setMutedAuthorIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('zunivo_muted_status_authors');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [friends, setFriends] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(true);

  // Composer state
  const [storyType, setStoryType] = useState<'text' | 'photo' | 'video'>('text');
  const [textContent, setTextContent] = useState('');
  const [bgStyle, setBgStyle] = useState(STORY_BG_PRESETS[0]);
  const [privacyMode, setPrivacyMode] = useState<StatusPrivacyMode>('contacts');
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [allowedIds, setAllowedIds] = useState<string[]>([]);
  const [highlightTitle, setHighlightTitle] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'success' | 'danger'; text: string } | null>(null);

  // Viewer state
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [activeStoryViewers, setActiveStoryViewers] = useState<StoryViewEntry[]>([]);
  const [replyText, setReplyText] = useState('');

  const loadStoriesAndPrivacy = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: storyRows }, { data: myViewRows }, { data: prefRow }, { data: hubData }] = await Promise.all([
      supabase
        .from('stories')
        .select('*')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false }),
      supabase.from('story_views').select('story_id').eq('viewer_id', user.id),
      supabase.from('status_privacy_settings').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.rpc('get_friends_hub_data'),
    ]);

    const hub = hubData as FriendsHubData | null;
    setFriends((hub?.friends ?? []).map((f) => f.profile));

    if (prefRow) {
      const m = prefRow.default_mode as StatusPrivacyMode;
      if (m === 'contacts' || m === 'contacts_except' || m === 'only_share_with') {
        setPrivacyMode(m);
      }
      setExcludedIds((prefRow.excluded_user_ids as string[]) ?? []);
      setAllowedIds((prefRow.included_user_ids as string[]) ?? []);
    }

    setViewedStoryIds(new Set((myViewRows ?? []).map((r) => String(r.story_id))));

    const list = (storyRows ?? []) as unknown as Story[];
    const profMap = await fetchPublicProfilesMap(list.map((s) => s.author_id));

    // Refresh short-lived signed URLs for private storage paths
    const enriched = await Promise.all(
      list.map(async (s) => {
        let resolvedUrl = s.media_url;
        if (s.media_storage_path) {
          const { data: signed } = await supabase.storage
            .from('stories')
            .createSignedUrl(s.media_storage_path, 60 * 60 * 6);
          if (signed?.signedUrl) resolvedUrl = signed.signedUrl;
        }
        return {
          ...s,
          media_url: resolvedUrl,
          author: profMap[s.author_id] as unknown as Story['author'],
        };
      }),
    );

    setStories(enriched);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadStoriesAndPrivacy();
  }, [loadStoriesAndPrivacy]);

  const loadViewersForStory = useCallback(async (story: Story) => {
    if (!user?.id || story.author_id !== user.id) {
      setActiveStoryViewers([]);
      return;
    }
    const { data } = await supabase
      .from('story_views')
      .select('viewer_id, reaction, reply_text, viewed_at')
      .eq('story_id', story.id)
      .order('viewed_at', { ascending: false });
    const rows = (data ?? []) as unknown as StoryViewEntry[];
    const map = await fetchPublicProfilesMap(rows.map((r) => r.viewer_id));
    setActiveStoryViewers(rows.map((r) => ({ ...r, profile: map[r.viewer_id] })));
  }, [user?.id]);

  const saveDefaultPrivacySettings = async (
    nextMode: StatusPrivacyMode,
    nextExcluded: string[],
    nextAllowed: string[],
  ) => {
    if (!user?.id) return;
    const { error } = await supabase.from('status_privacy_settings').upsert({
      user_id: user.id,
      default_mode: nextMode,
      excluded_user_ids: nextExcluded,
      included_user_ids: nextAllowed,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
    } else {
      setFeedback({ type: 'success', text: 'Status privacy settings saved and enforced server-side.' });
      setPrivacyModalOpen(false);
    }
  };

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    if (storyType === 'text' && !textContent.trim()) {
      setFeedback({ type: 'danger', text: 'Enter status text to publish.' });
      return;
    }
    if (storyType !== 'text' && !mediaFile) {
      setFeedback({ type: 'danger', text: `Choose a ${storyType} file to publish.` });
      return;
    }
    if (privacyMode === 'only_share_with' && allowedIds.length === 0) {
      setFeedback({ type: 'danger', text: 'Select at least one friend for "Only Share With..." privacy mode.' });
      setPrivacyModalOpen(true);
      return;
    }

    setSaving(true);
    setFeedback(null);
    let mediaUrl: string | null = null;
    let storagePath: string | null = null;
    if (mediaFile) {
      storagePath = `${user.id}/stories/${Date.now()}_${mediaFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('stories').upload(storagePath, mediaFile);
      if (upErr) {
        setSaving(false);
        setFeedback({ type: 'danger', text: `Media upload failed: ${upErr.message}` });
        return;
      }
      const { data: signed } = await supabase.storage.from('stories').createSignedUrl(storagePath, 60 * 60 * 24);
      mediaUrl = signed?.signedUrl ?? null;
    }

    const { error: insErr } = await supabase.from('stories').insert({
      author_id: user.id,
      story_type: storyType,
      text_content: textContent.trim() || null,
      media_url: mediaUrl,
      media_storage_path: storagePath,
      background_style: bgStyle,
      privacy: privacyMode,
      excluded_viewer_ids: privacyMode === 'contacts_except' ? excludedIds : [],
      allowed_viewer_ids: privacyMode === 'only_share_with' ? allowedIds : [],
      highlight_title: highlightTitle.trim() || null,
    });

    setSaving(false);
    if (insErr) {
      setFeedback({ type: 'danger', text: insErr.message });
      return;
    }

    setTextContent('');
    setMediaFile(null);
    setHighlightTitle('');
    setFeedback({ type: 'success', text: '24-hour Status published with server-enforced privacy.' });
    await loadStoriesAndPrivacy();
  };

  const handleDeleteStory = async (storyId: string) => {
    if (!user?.id) return;
    const { error } = await supabase.from('stories').delete().eq('id', storyId).eq('author_id', user.id);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    if (activeStory?.id === storyId) setActiveStory(null);
    setFeedback({ type: 'info', text: 'Status deleted.' });
    await loadStoriesAndPrivacy();
  };

  const recordViewOrReaction = async (story: Story, reaction?: string, reply?: string) => {
    if (!user?.id) return;
    setViewedStoryIds((prev) => new Set(prev).add(story.id));
    await supabase.from('story_views').upsert(
      {
        story_id: story.id,
        viewer_id: user.id,
        reaction: reaction ?? null,
        reply_text: reply ?? null,
      },
      { onConflict: 'story_id,viewer_id' },
    );
    if (reaction) {
      setFeedback({ type: 'success', text: `Reacted ${reaction} to ${story.author?.display_name ?? 'status'}.` });
    } else if (reply) {
      setFeedback({ type: 'success', text: 'Private reply sent to status author.' });
    }
  };

  const toggleMuteAuthor = (authorId: string) => {
    setMutedAuthorIds((prev) => {
      const next = new Set(prev);
      if (next.has(authorId)) next.delete(authorId);
      else next.add(authorId);
      try {
        localStorage.setItem('zunivo_muted_status_authors', JSON.stringify([...next]));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const myStories = useMemo(() => stories.filter((s) => s.author_id === user?.id), [stories, user?.id]);
  const friendStories = useMemo(() => stories.filter((s) => s.author_id !== user?.id), [stories, user?.id]);
  const unviewedFriends = useMemo(
    () => friendStories.filter((s) => !viewedStoryIds.has(s.id) && !mutedAuthorIds.has(s.author_id)),
    [friendStories, viewedStoryIds, mutedAuthorIds],
  );
  const viewedFriends = useMemo(
    () => friendStories.filter((s) => viewedStoryIds.has(s.id) && !mutedAuthorIds.has(s.author_id)),
    [friendStories, viewedStoryIds, mutedAuthorIds],
  );
  const mutedFriends = useMemo(
    () => friendStories.filter((s) => mutedAuthorIds.has(s.author_id)),
    [friendStories, mutedAuthorIds],
  );

  const privacySummary =
    privacyMode === 'contacts'
      ? 'My Contacts (all ZUNIVO friends)'
      : privacyMode === 'contacts_except'
        ? `My Contacts Except (${excludedIds.length} excluded)`
        : `Only Share With (${allowedIds.length} selected)`;

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in for Status & Stories"
        description="Share 24-hour photo, video, and text status updates with WhatsApp-style privacy enforced at database and storage levels."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {feedback && (
        <div className={`z-alert ${feedback.type}`} style={{ fontSize: 'var(--text-xs)' }}>
          <span style={{ flex: 1 }}>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      <div className="z-grid-2">
        {/* Status Publisher */}
        <form onSubmit={handlePublishStory} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
              <CircleDot size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Add Status (24h)
            </h2>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setPrivacyModalOpen(true)}>
              <Shield size={13} /> Status Privacy
            </button>
          </div>

          <div className="z-card-elevated" style={{ padding: '8px 10px', fontSize: 'var(--text-xs)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={13} style={{ color: 'var(--status-success)', flexShrink: 0 }} />
            <span style={{ flex: 1 }}>
              Audience: <strong>{privacySummary}</strong> — enforced by Postgres &amp; Storage RLS.
            </span>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'text' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('text')}>
              <Type size={14} /> Text Status
            </button>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'photo' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('photo')}>
              <Image size={14} /> Photo
            </button>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'video' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('video')}>
              <Sparkles size={14} /> Video
            </button>
          </div>

          {storyType !== 'text' && (
            <input
              type="file"
              className="z-input"
              accept={storyType === 'photo' ? 'image/*' : 'video/*'}
              onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)}
            />
          )}

          <textarea
            className="z-textarea"
            rows={storyType === 'text' ? 3 : 2}
            placeholder={storyType === 'text' ? 'Write a 24-hour status update...' : 'Add a caption (optional)...'}
            value={textContent}
            onChange={(e) => setTextContent(e.target.value)}
          />

          {storyType === 'text' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {STORY_BG_PRESETS.map((bg) => (
                <button
                  key={bg}
                  type="button"
                  aria-label="Select status background color"
                  onClick={() => setBgStyle(bg)}
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '999px',
                    background: bg,
                    border: bgStyle === bg ? '2px solid #fff' : '1px solid var(--border-strong)',
                  }}
                />
              ))}
            </div>
          )}

          <input
            className="z-input"
            placeholder="Save to Highlight album (optional, e.g. Travel, Work)"
            value={highlightTitle}
            onChange={(e) => setHighlightTitle(e.target.value)}
          />

          <button type="submit" className="z-btn z-btn-primary" disabled={saving}>
            <Plus size={15} /> {saving ? 'Publishing...' : 'Publish Status'}
          </button>
        </form>

        {/* Active Status Viewer & Viewer List */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Status Viewer</h3>
            {activeStory && activeStory.author_id === user.id && (
              <button type="button" className="z-btn z-btn-danger z-btn-sm" onClick={() => void handleDeleteStory(activeStory.id)}>
                <Trash2 size={13} /> Delete
              </button>
            )}
          </div>

          {activeStory ? (
            <>
              <div
                style={{
                  borderRadius: 16,
                  minHeight: 240,
                  padding: 18,
                  background: activeStory.background_style || STORY_BG_PRESETS[0],
                  color: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <UserAvatar name={activeStory.author?.display_name ?? 'User'} src={activeStory.author?.avatar_url} size={32} />
                    <div style={{ fontSize: 'var(--text-xs)' }}>
                      <strong>{activeStory.author?.display_name}</strong>
                      <div style={{ fontSize: 10.5, opacity: 0.85 }}>{activeStory.privacy.replace(/_/g, ' ')}</div>
                    </div>
                  </div>
                  {activeStory.author_id !== user.id && (
                    <button
                      type="button"
                      className="z-btn z-btn-secondary z-btn-sm"
                      onClick={() => toggleMuteAuthor(activeStory.author_id)}
                    >
                      {mutedAuthorIds.has(activeStory.author_id) ? <><Volume2 size={12} /> Unmute</> : <><BellOff size={12} /> Mute</>}
                    </button>
                  )}
                </div>

                {activeStory.story_type === 'photo' && activeStory.media_url && (
                  <img src={activeStory.media_url} alt="Status" style={{ borderRadius: 12, maxHeight: 250, objectFit: 'contain', margin: '10px auto' }} />
                )}
                {activeStory.story_type === 'video' && activeStory.media_url && (
                  <video src={activeStory.media_url} controls style={{ borderRadius: 12, maxHeight: 250, width: '100%' }} />
                )}
                {activeStory.text_content && (
                  <div className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, textAlign: 'center', margin: '18px 0' }}>
                    {activeStory.text_content}
                  </div>
                )}
                <div style={{ fontSize: 11, opacity: 0.8 }}>
                  Expires: {new Date(activeStory.expires_at).toLocaleString()}
                </div>
              </div>

              {activeStory.author_id !== user.id ? (
                <>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {QUICK_STORY_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        className="z-btn z-btn-secondary z-btn-sm"
                        onClick={() => void recordViewOrReaction(activeStory, em)}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="z-input"
                      placeholder="Send a private reply..."
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                    />
                    <button
                      type="button"
                      className="z-btn z-btn-primary z-btn-sm"
                      disabled={!replyText.trim()}
                      onClick={async () => {
                        await recordViewOrReaction(activeStory, undefined, replyText.trim());
                        setReplyText('');
                      }}
                    >
                      <Send size={13} /> Reply
                    </button>
                  </div>
                </>
              ) : (
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Eye size={13} /> Viewed by {activeStoryViewers.length} {activeStoryViewers.length === 1 ? 'contact' : 'contacts'}
                  </div>
                  {activeStoryViewers.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No views yet.</div>
                  ) : (
                    activeStoryViewers.map((v) => (
                      <div key={v.viewer_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                        <span>{v.profile?.display_name ?? 'Contact'} {v.reaction ? `• ${v.reaction}` : ''}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{v.reply_text ? `"${v.reply_text}"` : new Date(v.viewed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          ) : (
            <EmptyState
              icon={<Eye size={28} />}
              title="Tap any Status to view"
              description="My Status, Unviewed Friends' Status, and Viewed Status appear below."
            />
          )}
        </div>
      </div>

      {/* WhatsApp-Style Status Sections: My Status / Unviewed / Viewed / Muted */}
      {loading ? (
        <LoadingBlock rows={2} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* My Status */}
          <div className="z-card">
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 10 }}>
              My Status ({myStories.length})
            </h3>
            {myStories.length === 0 ? (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                You haven&apos;t posted a status in the last 24 hours.
              </div>
            ) : (
              <div className="z-grid-3">
                {myStories.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="z-card-elevated"
                    onClick={() => {
                      setActiveStory(s);
                      void loadViewersForStory(s);
                    }}
                    style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6, borderColor: activeStory?.id === s.id ? 'var(--brand-cobalt-bright)' : undefined }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                      <span style={{ textTransform: 'capitalize' }}>{s.story_type}</span>
                      <span>{s.privacy.replace(/_/g, ' ')}</span>
                    </div>
                    <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>
                      {s.text_content || s.highlight_title || 'Media status'}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Unviewed Friends' Status */}
          <div className="z-card">
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Heart size={15} style={{ color: 'var(--brand-cobalt-bright)' }} /> Recent Updates ({unviewedFriends.length})
            </h3>
            {unviewedFriends.length === 0 ? (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                No new unviewed status updates from your friends.
              </div>
            ) : (
              <div className="z-grid-3">
                {unviewedFriends.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="z-card-elevated"
                    onClick={() => {
                      setActiveStory(s);
                      void recordViewOrReaction(s);
                    }}
                    style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, borderColor: 'var(--brand-cobalt-bright)' }}
                  >
                    <div style={{ padding: 2, borderRadius: '999px', border: '2px solid var(--brand-cobalt-bright)' }}>
                      <UserAvatar name={s.author?.display_name ?? 'Friend'} src={s.author?.avatar_url} size={36} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>{s.author?.display_name}</div>
                      <div className="truncate" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{s.text_content || 'Media status'}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Viewed Status */}
          {viewedFriends.length > 0 && (
            <div className="z-card">
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 10, color: 'var(--text-secondary)' }}>
                Viewed Updates ({viewedFriends.length})
              </h3>
              <div className="z-grid-3">
                {viewedFriends.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="z-card-elevated"
                    onClick={() => setActiveStory(s)}
                    style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, opacity: 0.8 }}
                  >
                    <UserAvatar name={s.author?.display_name ?? 'Friend'} src={s.author?.avatar_url} size={34} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>{s.author?.display_name}</div>
                      <div className="truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.text_content || 'Media status'}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Muted Status */}
          {mutedFriends.length > 0 && (
            <div className="z-card">
              <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, marginBottom: 8, color: 'var(--text-muted)' }}>
                Muted Updates ({mutedFriends.length})
              </h3>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {mutedFriends.map((s) => (
                  <button key={s.id} type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setActiveStory(s)}>
                    <BellOff size={12} /> {s.author?.display_name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3-Mode WhatsApp Status Privacy Modal */}
      {privacyModalOpen && (
        <div className="z-modal-backdrop" onClick={() => setPrivacyModalOpen(false)} role="dialog" aria-modal="true">
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Shield size={16} /> Status Privacy (Enforced Server-Side)
              </h3>
              <button type="button" className="z-btn-icon" onClick={() => setPrivacyModalOpen(false)}><X size={17} /></button>
            </div>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              Excluded users are blocked at both PostgreSQL Row-Level Security and Supabase Storage signed-URL levels.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(
                [
                  { id: 'contacts', label: 'My Contacts', desc: 'Share with all your accepted ZUNIVO friends.' },
                  { id: 'contacts_except', label: 'My Contacts Except...', desc: 'Share with all friends except selected people.' },
                  { id: 'only_share_with', label: 'Only Share With...', desc: 'Share exclusively with the specific friends you pick.' },
                ] as Array<{ id: StatusPrivacyMode; label: string; desc: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPrivacyMode(opt.id)}
                  className="z-card-elevated"
                  style={{
                    textAlign: 'left',
                    padding: 10,
                    borderColor: privacyMode === opt.id ? 'var(--brand-cobalt-bright)' : undefined,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{opt.label}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{opt.desc}</div>
                  </div>
                  {privacyMode === opt.id && <Check size={16} style={{ color: 'var(--brand-cobalt-bright)' }} />}
                </button>
              ))}
            </div>

            {privacyMode !== 'contacts' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Users size={13} />
                  {privacyMode === 'contacts_except' ? 'Select Friends to Exclude' : 'Select Friends to Share With'}
                </div>
                <div style={{ maxHeight: 190, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {friends.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Add friends first to configure friend-specific status lists.</div>
                  ) : (
                    friends.map((f) => {
                      const list = privacyMode === 'contacts_except' ? excludedIds : allowedIds;
                      const picked = list.includes(f.id);
                      const toggle = () => {
                        if (privacyMode === 'contacts_except') {
                          setExcludedIds((prev) => (picked ? prev.filter((id) => id !== f.id) : [...prev, f.id]));
                        } else {
                          setAllowedIds((prev) => (picked ? prev.filter((id) => id !== f.id) : [...prev, f.id]));
                        }
                      };
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={toggle}
                          className="z-card-elevated"
                          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 8 }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <UserAvatar name={f.display_name} src={f.avatar_url} size={28} />
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>{f.display_name} (@{f.username})</span>
                          </div>
                          {picked && <span className={`z-pill ${privacyMode === 'contacts_except' ? 'danger' : 'info'}`}>{privacyMode === 'contacts_except' ? 'Excluded' : 'Included'}</span>}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setPrivacyModalOpen(false)}>Close</button>
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                onClick={() => void saveDefaultPrivacySettings(privacyMode, excludedIds, allowedIds)}
              >
                Save Privacy Defaults
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
