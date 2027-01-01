import React, { useCallback, useEffect, useState } from 'react';
import { CircleDot, Eye, Heart, Image, Plus, Shield, Sparkles, Type } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { Story } from '../types/database';

const STORY_BG_PRESETS = [
  'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
  'linear-gradient(135deg, #111827 0%, #374151 100%)',
  'linear-gradient(135deg, #064e3b 0%, #0f766e 100%)',
  'linear-gradient(135deg, #1e1b4b 0%, #312e81 100%)',
];

export const StoriesPage: React.FC = () => {
  const { user } = useAuth();
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [storyType, setStoryType] = useState<'text' | 'photo' | 'video'>('text');
  const [textContent, setTextContent] = useState('');
  const [bgStyle, setBgStyle] = useState(STORY_BG_PRESETS[0]);
  const [privacy, setPrivacy] = useState<'everyone' | 'followers' | 'close_friends'>('everyone');
  const [highlightTitle, setHighlightTitle] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [replyText, setReplyText] = useState('');

  const loadStories = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data } = await supabase
      .from('stories')
      .select('*')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false });
    const list = (data ?? []) as unknown as Story[];
    const profMap = await fetchPublicProfilesMap(list.map((s) => s.author_id));
    setStories(list.map((s) => ({ ...s, author: profMap[s.author_id] as unknown as Story['author'] })));
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    loadStories();
  }, [loadStories]);

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    if (storyType === 'text' && !textContent.trim()) return;
    if (storyType !== 'text' && !mediaFile) return;

    setSaving(true);
    let mediaUrl: string | null = null;
    if (mediaFile) {
      const path = `${user.id}/stories/${Date.now()}_${mediaFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('stories').upload(path, mediaFile);
      if (!upErr) {
        const { data: signed } = await supabase.storage.from('stories').createSignedUrl(path, 60 * 60 * 24 * 2);
        mediaUrl = signed?.signedUrl ?? path;
      }
    }

    await supabase.from('stories').insert({
      author_id: user.id,
      story_type: storyType,
      text_content: textContent.trim() || null,
      media_url: mediaUrl,
      background_style: bgStyle,
      privacy,
      highlight_title: highlightTitle.trim() || null,
    });

    setSaving(false);
    setTextContent('');
    setMediaFile(null);
    setHighlightTitle('');
    loadStories();
  };

  const recordViewOrReaction = async (story: Story, reaction?: string, reply?: string) => {
    if (!user?.id) return;
    await supabase.from('story_views').upsert({
      story_id: story.id,
      viewer_id: user.id,
      reaction: reaction ?? null,
      reply_text: reply ?? null,
    });
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in for Stories & Status"
        description="Publish 24-hour photo, video, and text stories with Close Friends privacy, Highlights, and Viewer Insights."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="z-grid-2">
        <form onSubmit={handlePublishStory} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <CircleDot size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Create 24-Hour Story
          </h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'text' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('text')}>
              <Type size={14} /> Text
            </button>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'photo' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('photo')}>
              <Image size={14} /> Photo
            </button>
            <button type="button" className={`z-btn z-btn-sm ${storyType === 'video' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setStoryType('video')}>
              <Sparkles size={14} /> Video
            </button>
          </div>

          {storyType === 'text' ? (
            <>
              <textarea
                className="z-textarea"
                rows={3}
                placeholder="Write a 24-hour status update..."
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                {STORY_BG_PRESETS.map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    aria-label="Select story background"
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
            </>
          ) : (
            <input
              type="file"
              className="z-input"
              accept={storyType === 'photo' ? 'image/*' : 'video/*'}
              onChange={(e) => setMediaFile(e.target.files?.[0] ?? null)}
            />
          )}

          <div className="z-grid-2" style={{ gap: 8 }}>
            <div>
              <label className="z-label"><Shield size={12} /> Story Privacy</label>
              <select className="z-select" value={privacy} onChange={(e) => setPrivacy(e.target.value as Story['privacy'])}>
                <option value="everyone">Everyone</option>
                <option value="followers">Followers Only</option>
                <option value="close_friends">Close Friends</option>
              </select>
            </div>
            <div>
              <label className="z-label">Save to Highlight (Optional)</label>
              <input className="z-input" placeholder="e.g. Travel, Launches" value={highlightTitle} onChange={(e) => setHighlightTitle(e.target.value)} />
            </div>
          </div>

          <button type="submit" className="z-btn z-btn-primary" disabled={saving}>
            <Plus size={15} /> {saving ? 'Publishing...' : 'Publish Story (24h)'}
          </button>
        </form>

        {/* Active Story Viewer */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Story Viewer</h3>
          {activeStory ? (
            <>
              <div
                style={{
                  borderRadius: 16,
                  minHeight: 240,
                  padding: 20,
                  background: activeStory.background_style || STORY_BG_PRESETS[0],
                  color: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <UserAvatar name={activeStory.author?.display_name ?? 'User'} src={activeStory.author?.avatar_url} size={32} />
                  <div style={{ fontSize: 'var(--text-xs)' }}>
                    <strong>{activeStory.author?.display_name}</strong> • {activeStory.privacy.replace('_', ' ')}
                  </div>
                </div>
                {activeStory.story_type === 'photo' && activeStory.media_url && (
                  <img src={activeStory.media_url} alt="Story" style={{ borderRadius: 12, maxHeight: 260, objectFit: 'contain', margin: '10px auto' }} />
                )}
                {activeStory.story_type === 'video' && activeStory.media_url && (
                  <video src={activeStory.media_url} controls style={{ borderRadius: 12, maxHeight: 260, width: '100%' }} />
                )}
                {activeStory.text_content && (
                  <div className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, textAlign: 'center', margin: '24px 0' }}>
                    {activeStory.text_content}
                  </div>
                )}
                <div style={{ fontSize: 11, opacity: 0.8 }}>
                  Expires: {new Date(activeStory.expires_at).toLocaleString()}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="z-input" placeholder="Reply to story..." value={replyText} onChange={(e) => setReplyText(e.target.value)} />
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => recordViewOrReaction(activeStory, '❤️', undefined)}
                >
                  <Heart size={14} />
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-primary z-btn-sm"
                  onClick={async () => {
                    await recordViewOrReaction(activeStory, undefined, replyText);
                    setReplyText('');
                  }}
                >
                  Send
                </button>
              </div>
            </>
          ) : (
            <EmptyState
              icon={<Eye size={28} />}
              title="Select a Story"
              description="Tap any active 24-hour story below to view, react, or reply."
            />
          )}
        </div>
      </div>

      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>
          Active 24-Hour Stories
        </h3>
        {loading ? (
          <LoadingBlock rows={2} />
        ) : stories.length === 0 ? (
          <EmptyState title="No active stories" description="Create your first 24-hour story above." />
        ) : (
          <div className="z-grid-3">
            {stories.map((s) => (
              <button
                key={s.id}
                type="button"
                className="z-card-elevated"
                onClick={() => {
                  setActiveStory(s);
                  recordViewOrReaction(s);
                }}
                style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <UserAvatar name={s.author?.display_name ?? 'User'} src={s.author?.avatar_url} size={34} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-xs)' }}>{s.author?.display_name}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.story_type} • {s.privacy}</div>
                  </div>
                </div>
                <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                  {s.text_content || s.highlight_title || 'Media story'}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
