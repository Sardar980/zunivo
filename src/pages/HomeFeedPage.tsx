import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bookmark,
  Compass,
  Flag,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  Palette,
  PhoneCall,
  Send,
  Share2,
  ShieldOff,
  Sparkles,
  TrendingUp,
  UserPlus,
  Video,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { BrandFooter } from '../components/BrandMark';
import { WallpaperPickerModal } from '../components/WallpaperPickerModal';
import { EmptyState, ErrorBanner, LoadingBlock, UserAvatar } from '../components/StatusViews';
import type { Post, PublicProfile, Story } from '../types/database';

export const HomeFeedPage: React.FC<{ exploreMode?: boolean }> = ({ exploreMode = false }) => {
  const { user, profile } = useAuth();
  const navigate = useNavigate();

  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [suggestedProfiles, setSuggestedProfiles] = useState<PublicProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTag, setSearchTag] = useState('');

  // Composer state
  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'followers' | 'private'>('public');
  const [files, setFiles] = useState<File[]>([]);
  const [posting, setPosting] = useState(false);

  // Comments drawer per post
  const [openCommentsPostId, setOpenCommentsPostId] = useState<string | null>(null);
  const [comments, setComments] = useState<Array<{ id: string; content: string; created_at: string; author?: PublicProfile }>>([]);
  const [commentText, setCommentText] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setError(null);
    let query = supabase
      .from('posts')
      .select('*')
      .eq('is_archived', false)
      .order('created_at', { ascending: false })
      .limit(40);

    if (searchTag.trim()) {
      const clean = searchTag.trim().replace(/^#/, '').toLowerCase();
      query = query.contains('hashtags', [clean]);
    }

    const [{ data: postData, error: postErr }, { data: storyData }, { data: profData }] = await Promise.all([
      query,
      user
        ? supabase.from('stories').select('*').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(15)
        : Promise.resolve({ data: [] }),
      supabase
        .from('public_profiles')
        .select('id,zunivo_uid,username,display_name,bio,avatar_url,cover_url,is_verified,is_private,is_online,last_seen_at,created_at')
        .eq('is_private', false)
        .eq('is_suspended', false)
        .order('created_at', { ascending: false })
        .limit(6),
    ]);

    const rawPosts = (postData ?? []) as unknown as Post[];
    const rawStories = (storyData ?? []) as unknown as Story[];
    const profMap = await fetchPublicProfilesMap([
      ...rawPosts.map((p) => p.author_id),
      ...rawStories.map((s) => s.author_id),
    ]);

    if (postErr) {
      setError(postErr.message);
    } else {
      setPosts(rawPosts.map((p) => ({ ...p, author: profMap[p.author_id] as unknown as Post['author'] })));
    }
    setStories(rawStories.map((s) => ({ ...s, author: profMap[s.author_id] as unknown as Story['author'] })));
    setSuggestedProfiles(((profData ?? []) as PublicProfile[]).filter((p) => p.id !== user?.id));
    setLoading(false);
  }, [searchTag, user]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || (!content.trim() && files.length === 0)) return;
    setPosting(true);
    setError(null);

    const mediaUrls: string[] = [];
    for (const f of files.slice(0, 6)) {
      const path = `${user.id}/posts/${Date.now()}_${f.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from('post-media').upload(path, f);
      if (!upErr) {
        const { data: signed } = await supabase.storage.from('post-media').createSignedUrl(path, 60 * 60 * 24 * 30);
        if (signed?.signedUrl) mediaUrls.push(signed.signedUrl);
      }
    }

    const hashtags = Array.from(new Set((content.match(/#([a-zA-Z0-9_]+)/g) ?? []).map((h) => h.slice(1).toLowerCase())));
    const mentions = Array.from(new Set((content.match(/@([a-zA-Z0-9_]+)/g) ?? []).map((m) => m.slice(1).toLowerCase())));
    const postType: Post['post_type'] =
      files.length === 0
        ? 'text'
        : files[0].type.startsWith('video/')
          ? 'video'
          : files.length > 1
            ? 'multi_photo'
            : 'photo';

    const { error: insErr } = await supabase.from('posts').insert({
      author_id: user.id,
      post_type: postType,
      content: content.trim(),
      media_urls: mediaUrls,
      hashtags,
      mentions,
      visibility,
    });

    setPosting(false);
    if (insErr) {
      setError(insErr.message);
      return;
    }
    setContent('');
    setFiles([]);
    setToast('Post published to ZUNIVO Feed.');
    loadFeed();
  };

  const handleReact = async (post: Post) => {
    if (!user?.id) {
      navigate('/auth');
      return;
    }
    const { error: rErr } = await supabase
      .from('post_reactions')
      .insert({ post_id: post.id, user_id: user.id, reaction_type: 'like' });
    if (rErr) {
      await supabase.from('post_reactions').delete().eq('post_id', post.id).eq('user_id', user.id);
    }
    loadFeed();
  };

  const handleBookmark = async (postId: string) => {
    if (!user?.id) {
      navigate('/auth');
      return;
    }
    await supabase.from('post_bookmarks').upsert({ user_id: user.id, post_id: postId });
    setToast('Saved to your Bookmarks.');
  };

  const openComments = async (postId: string) => {
    if (openCommentsPostId === postId) {
      setOpenCommentsPostId(null);
      return;
    }
    setOpenCommentsPostId(postId);
    const { data } = await supabase
      .from('post_comments')
      .select('id, author_id, content, created_at')
      .eq('post_id', postId)
      .order('created_at', { ascending: true });
    const rows = (data ?? []) as Array<{ id: string; author_id: string; content: string; created_at: string }>;
    const profMap = await fetchPublicProfilesMap(rows.map((r) => r.author_id));
    setComments(rows.map((r) => ({ id: r.id, content: r.content, created_at: r.created_at, author: profMap[r.author_id] })));
  };

  const submitComment = async (post: Post) => {
    if (!user?.id || !commentText.trim()) return;
    await supabase.from('post_comments').insert({ post_id: post.id, author_id: user.id, content: commentText.trim() });
    setCommentText('');
    openComments(post.id);
    loadFeed();
  };

  const handleFollow = async (targetId: string) => {
    if (!user?.id) {
      navigate('/auth');
      return;
    }
    await supabase.from('follows').upsert({ follower_id: user.id, following_id: targetId, status: 'accepted' });
    setToast('Following updated.');
  };

  const trendingTags = Array.from(new Set(posts.flatMap((p) => p.hashtags ?? []))).slice(0, 10);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 1220, margin: '0 auto', width: '100%' }}>
    <div className="z-feed-layout">
      {/* Main Feed Column */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        {/* Authenticated Dashboard Quick Command Center */}
        {user && profile && !exploreMode && (
          <div
            className="z-card"
            style={{
              background: 'linear-gradient(135deg, rgba(59,130,246,0.16) 0%, rgba(99,102,241,0.11) 55%, var(--bg-surface) 100%)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              borderColor: 'rgba(59,130,246,0.26)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <UserAvatar name={profile.display_name} src={profile.avatar_url} size={46} online />
                <div style={{ minWidth: 0 }}>
                  <div className="font-display truncate" style={{ fontSize: 'var(--text-base)', fontWeight: 800 }}>
                    Welcome back, {profile.display_name}
                  </div>
                  <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    @{profile.username} • <span className="font-mono">{profile.zunivo_uid}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => setWallpaperOpen(true)}
              >
                <Palette size={14} /> Wallpapers &amp; Theme
              </button>
            </div>
            <div className="z-hscroll" style={{ gap: 8 }}>
              <Link to="/chats" className="z-btn z-btn-primary z-btn-sm">
                <MessageCircle size={14} /> Private Chats
              </Link>
              <Link to="/innovation" className="z-btn z-btn-secondary z-btn-sm">
                <Sparkles size={14} /> Innovation Studio
              </Link>
              <Link to="/meetings" className="z-btn z-btn-secondary z-btn-sm">
                <PhoneCall size={14} /> Meeting Rooms
              </Link>
              <Link to="/channels" className="z-btn z-btn-secondary z-btn-sm">
                <Share2 size={14} /> Channels
              </Link>
              <Link to="/devices" className="z-btn z-btn-secondary z-btn-sm">
                <UserPlus size={14} /> Linked Devices
              </Link>
              <Link to="/ecosystem" className="z-btn z-btn-secondary z-btn-sm">
                <Compass size={14} /> Hub &amp; Vault
              </Link>
              <Link to="/privacy-room" className="z-btn z-btn-secondary z-btn-sm">
                <ShieldOff size={14} /> Privacy Control Room
              </Link>
            </div>
          </div>
        )}

        {/* Hero Welcome Banner for Visitors */}
        {!user && (
          <div
            className="z-card"
            style={{
              padding: 0,
              overflow: 'hidden',
              background: 'linear-gradient(135deg, #0b1120 0%, #16213e 60%, #111827 100%)',
              color: '#f8fafc',
              borderColor: 'rgba(96, 165, 250, 0.25)',
            }}
          >
            <img
              src="/brand/zunivo-feature-graphic.jpg"
              alt="ZUNIVO — One World. Every Connection."
              style={{ width: '100%', maxHeight: 205, objectFit: 'cover' }}
            />
            <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="z-pill info">ZUNIVO v4.1.0</span>
                <span style={{ fontSize: 'var(--text-xs)', color: '#94a3b8' }}>Global Social Communication Super App</span>
              </div>
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>
                One World. Every Connection.
              </h2>
              <p style={{ fontSize: 'var(--text-sm)', color: '#cbd5e1', maxWidth: 640 }}>
                Multi-device E2EE v2 messaging, real native Android MediaProjection screen sharing &amp; HD calling, AMOLED &amp; Custom Gradient Studio, Live Language Bridge, Collaboration Canvas, Digital Identity, Time Capsule 2.0, and Privacy Control Room.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <Link to="/auth" className="z-btn z-btn-primary">Create Account / Sign In</Link>
                <button
                  type="button"
                  className="z-btn z-btn-secondary"
                  style={{ color: '#f8fafc', borderColor: 'rgba(255,255,255,0.22)', background: 'rgba(255,255,255,0.08)' }}
                  onClick={() => setWallpaperOpen(true)}
                >
                  <Palette size={15} /> Wallpapers &amp; AMOLED
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Premium Feature Discovery Grid */}
        {!exploreMode && (
          <div className="z-discover-grid">
            <Link to="/innovation" className="z-card-elevated z-discover-tile">
              <span className="z-pill info" style={{ alignSelf: 'flex-start', fontSize: 10 }}>10 Modules</span>
              <strong style={{ fontSize: 'var(--text-sm)' }}>Innovation Studio</strong>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Language Bridge, AI Memory, Canvas, Timeline &amp; Share Hub</span>
            </Link>
            <Link to="/meetings" className="z-card-elevated z-discover-tile">
              <span className="z-pill info" style={{ alignSelf: 'flex-start', fontSize: 10 }}>Live WebRTC</span>
              <strong style={{ fontSize: 'var(--text-sm)' }}>Calls &amp; Meeting Rooms</strong>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Direct calls, native Android screen share &amp; host controls</span>
            </Link>
            <Link to="/devices" className="z-card-elevated z-discover-tile">
              <span className="z-pill success" style={{ alignSelf: 'flex-start', fontSize: 10 }}>E2EE v2</span>
              <strong style={{ fontSize: 'var(--text-sm)' }}>Linked Devices &amp; Privacy</strong>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>QR / pairing code, Android ↔ Desktop sync &amp; Control Room</span>
            </Link>
            <Link to="/ecosystem" className="z-card-elevated z-discover-tile">
              <span className="z-pill warning" style={{ alignSelf: 'flex-start', fontSize: 10 }}>Next-Gen</span>
              <strong style={{ fontSize: 'var(--text-sm)' }}>Digital Vault &amp; Channels</strong>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Private vault, Watch/Play Together, Communities &amp; Events</span>
            </Link>
          </div>
        )}
        <WallpaperPickerModal
          open={wallpaperOpen}
          initialScope="dashboard"
          onClose={() => setWallpaperOpen(false)}
          onApplied={(msg) => setToast(msg)}
        />

        {/* Stories Strip */}
        {!exploreMode && (
          <div className="z-card" style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="font-display" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>Stories &amp; Status (24h)</span>
              <Link to="/stories" className="z-btn z-btn-ghost z-btn-sm">Manage Stories</Link>
            </div>
            <div className="z-hscroll">
              <button
                type="button"
                onClick={() => navigate('/stories')}
                className="z-card-elevated"
                style={{ minWidth: 94, padding: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}
              >
                <UserAvatar name={profile?.display_name ?? '+'} src={profile?.avatar_url} size={44} />
                <span className="truncate" style={{ fontSize: 11, fontWeight: 600, maxWidth: 80 }}>Add Story</span>
              </button>
              {stories.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => navigate('/stories')}
                  className="z-card-elevated"
                  style={{
                    minWidth: 94,
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 6,
                    flexShrink: 0,
                    borderColor: 'var(--brand-cobalt)',
                  }}
                >
                  <UserAvatar name={st.author?.display_name ?? 'User'} src={st.author?.avatar_url} size={44} />
                  <span className="truncate" style={{ fontSize: 11, fontWeight: 600, maxWidth: 80 }}>
                    {st.author?.username ?? 'story'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Explore Search Bar */}
        {exploreMode && (
          <div className="z-card" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Compass size={18} style={{ color: 'var(--brand-cobalt-bright)', flexShrink: 0 }} />
            <input
              type="search"
              className="z-input"
              placeholder="Filter Explore by hashtag (e.g. technology, zunivo)..."
              value={searchTag}
              onChange={(e) => setSearchTag(e.target.value)}
            />
          </div>
        )}

        {toast && (
          <div className="z-alert success" role="status">
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
            <span style={{ fontSize: 'var(--text-xs)' }}>{toast}</span>
          </div>
        )}

        {error && <ErrorBanner message={error} onRetry={loadFeed} />}

        {/* Authenticated Post Composer */}
        {user && !exploreMode && (
          <form onSubmit={handlePublishPost} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <UserAvatar name={profile?.display_name ?? 'You'} src={profile?.avatar_url} size={40} online />
              <textarea
                className="z-textarea"
                rows={3}
                placeholder="Share an update with the world... Use #hashtags and @mentions"
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </div>
            {files.length > 0 && (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                Attached: {files.map((f) => f.name).join(', ')}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <label className="z-btn z-btn-secondary z-btn-sm" style={{ cursor: 'pointer' }}>
                  <ImageIcon size={14} /> Photos / Video
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/*"
                    hidden
                    onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                  />
                </label>
                <select
                  className="z-select"
                  aria-label="Post visibility"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as 'public' | 'followers' | 'private')}
                  style={{ width: 'auto', padding: '6px 10px', fontSize: 'var(--text-xs)' }}
                >
                  <option value="public">Public</option>
                  <option value="followers">Followers</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <button type="submit" className="z-btn z-btn-primary z-btn-sm" disabled={posting || (!content.trim() && files.length === 0)}>
                <Send size={14} /> {posting ? 'Publishing...' : 'Publish Post'}
              </button>
            </div>
          </form>
        )}

        {/* Posts Feed */}
        {loading ? (
          <LoadingBlock rows={3} />
        ) : posts.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={30} />}
            title={searchTag ? `No posts tagged #${searchTag}` : 'Your ZUNIVO feed is live and ready'}
            description="ZUNIVO never displays fabricated demo users or fake counters. Sign in and publish the first real post to start the live stream."
            action={
              !user ? (
                <Link to="/auth" className="z-btn z-btn-primary z-btn-sm">Sign In to Post</Link>
              ) : undefined
            }
          />
        ) : (
          posts.map((post) => (
            <article key={post.id} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <UserAvatar name={post.author?.display_name ?? 'User'} src={post.author?.avatar_url} size={40} online={post.author?.is_online} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                        {post.author?.display_name ?? 'ZUNIVO Member'}
                      </span>
                      {post.author?.is_verified && <span className="z-pill info" style={{ padding: '1px 6px', fontSize: 10 }}>Verified</span>}
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      @{post.author?.username ?? 'member'} • {new Date(post.created_at).toLocaleString()}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="z-btn-icon"
                  title="Report post"
                  aria-label="Report post"
                  onClick={async () => {
                    if (!user) return navigate('/auth');
                    await supabase.from('reports').insert({
                      reporter_id: user.id,
                      target_type: 'post',
                      target_id: post.id,
                      reason: 'spam',
                      details: 'Reported from feed.',
                    });
                    setToast('Post reported to Moderation Center.');
                  }}
                >
                  <Flag size={15} />
                </button>
              </div>

              {post.content && (
                <p className="break-words" style={{ fontSize: 'var(--text-base)', whiteSpace: 'pre-wrap' }}>
                  {post.content}
                </p>
              )}

              {Array.isArray(post.media_urls) && post.media_urls.length > 0 && (
                <div className={post.media_urls.length > 1 ? 'z-grid-2' : ''} style={{ gap: 8 }}>
                  {post.media_urls.map((url, idx) =>
                    post.post_type === 'video' ? (
                      <video key={idx} src={url} controls style={{ width: '100%', borderRadius: 12, maxHeight: 400 }} />
                    ) : (
                      <img key={idx} src={url} alt="Post attachment" style={{ width: '100%', borderRadius: 12, maxHeight: 420, objectFit: 'cover' }} />
                    ),
                  )}
                </div>
              )}

              {post.hashtags?.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {post.hashtags.map((tag) => (
                    <button key={tag} type="button" className="z-pill info" onClick={() => setSearchTag(tag)}>
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 6 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => handleReact(post)}>
                    <Heart size={15} /> {post.likes_count}
                  </button>
                  <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => openComments(post.id)}>
                    <MessageCircle size={15} /> {post.comments_count}
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    onClick={async () => {
                      await shareViaNativeSheet({ title: 'ZUNIVO Post', text: post.content, url: window.location.href });
                      setToast('Shared via system share sheet.');
                    }}
                  >
                    <Share2 size={15} /> Share
                  </button>
                </div>
                <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => handleBookmark(post.id)}>
                  <Bookmark size={15} /> Save
                </button>
              </div>

              {openCommentsPostId === post.id && (
                <div className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {comments.map((c) => (
                    <div key={c.id} style={{ fontSize: 'var(--text-xs)' }}>
                      <strong>@{c.author?.username ?? 'user'}:</strong> {c.content}
                    </div>
                  ))}
                  {user && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="z-input"
                        placeholder="Write a comment..."
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                      />
                      <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => submitComment(post)}>
                        Reply
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          ))
        )}
      </div>

      {/* Right Discovery Rail (Desktop) */}
      <aside style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <TrendingUp size={16} style={{ color: 'var(--brand-cobalt-bright)' }} /> Trending Hashtags
          </h3>
          {trendingTags.length === 0 ? (
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Real trending hashtags populate automatically as posts are published.
            </p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {trendingTags.map((t) => (
                <button key={t} type="button" className="z-pill" onClick={() => setSearchTag(t)}>
                  #{t}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>Registered Profiles</h3>
          {suggestedProfiles.length === 0 ? (
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Public registered ZUNIVO accounts will appear here as members join.
            </p>
          ) : (
            suggestedProfiles.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Link to={`/u/${encodeURIComponent(p.username)}`} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, textDecoration: 'none', color: 'inherit' }}>
                  <UserAvatar name={p.display_name} src={p.avatar_url} size={34} online={p.is_online} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>{p.display_name}</div>
                    <div className="truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>@{p.username}</div>
                  </div>
                </Link>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleFollow(p.id)}>
                  <UserPlus size={13} /> Follow
                </button>
              </div>
            ))
          )}
        </div>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="font-display" style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>Quick Launch</div>
          <Link to="/clips" className="z-btn z-btn-secondary z-btn-sm" style={{ justifyContent: 'flex-start' }}><Video size={14} /> Watch ZUNIVO Clips</Link>
          <Link to="/share-studio" className="z-btn z-btn-secondary z-btn-sm" style={{ justifyContent: 'flex-start' }}><Share2 size={14} /> Universal Share Studio</Link>
          <Link to="/ai" className="z-btn z-btn-secondary z-btn-sm" style={{ justifyContent: 'flex-start' }}><Sparkles size={14} /> ZUNIVO AI Assistant</Link>
        </div>
      </aside>
    </div>

    {/* Signature 3D Creator Branding Footer — Absolute Bottom of Dashboard */}
    <BrandFooter />
    </div>
  );
};
