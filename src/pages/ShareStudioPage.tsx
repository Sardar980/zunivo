import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  History,
  Link2,
  Save,
  Send,
  Share2,
  Sliders,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { EmptyState, PermissionDeniedState } from '../components/StatusViews';

interface PlatformCapability {
  platform: string;
  name: string;
  oauthConfigured: boolean;
  missingSecrets: string[];
  directPublishEligible: string;
  reviewRequirement: string;
  supportsDeepLink: boolean;
}

const TARGET_PLATFORMS = ['tiktok', 'instagram', 'facebook', 'youtube', 'whatsapp', 'telegram'] as const;

export const ShareStudioPage: React.FC = () => {
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [baseCaption, setBaseCaption] = useState('');
  const [hashtagsText, setHashtagsText] = useState('#ZUNIVO #OneWorldEveryConnection');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [platformCaptions, setPlatformCaptions] = useState<Record<string, string>>({});
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null);

  const [capabilities, setCapabilities] = useState<PlatformCapability[]>([]);
  const [drafts, setDrafts] = useState<Array<{ id: string; title: string; base_caption: string; aspect_ratio: string; updated_at: string }>>([]);
  const [history, setHistory] = useState<Array<{ id: string; platform: string; status: string; status_detail: string | null; created_at: string }>>([]);
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStudio = useCallback(async () => {
    if (!user?.id) return;
    const [capRes, draftRes, histRes] = await Promise.all([
      callEdgeFunction<{ capabilities: PlatformCapability[] }>('social-oauth-publish', { action: 'status' }, true),
      supabase.from('share_studio_drafts').select('id,title,base_caption,aspect_ratio,updated_at').eq('user_id', user.id).order('updated_at', { ascending: false }).limit(15),
      supabase.from('publish_history').select('id,platform,status,status_detail,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
    ]);
    if (capRes.ok && capRes.data?.capabilities) setCapabilities(capRes.data.capabilities);
    setDrafts((draftRes.data ?? []) as Array<{ id: string; title: string; base_caption: string; aspect_ratio: string; updated_at: string }>);
    setHistory((histRes.data ?? []) as Array<{ id: string; platform: string; status: string; status_detail: string | null; created_at: string }>);
  }, [user?.id]);

  useEffect(() => {
    loadStudio();
  }, [loadStudio]);

  const handleMediaPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setMediaFile(f);
    if (f.type.startsWith('image/')) {
      setThumbnailPreview(URL.createObjectURL(f));
    } else {
      setThumbnailPreview(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!user?.id) return;
    setBusy(true);
    const hashtags = hashtagsText.split(/[\s,]+/).map((h) => h.replace(/^#/, '').trim()).filter(Boolean);
    await supabase.from('share_studio_drafts').insert({
      user_id: user.id,
      title: title.trim() || 'Untitled Studio Draft',
      media_type: mediaFile?.type.startsWith('video/') ? 'video' : mediaFile ? 'photo' : 'text',
      aspect_ratio: aspectRatio,
      base_caption: baseCaption.trim(),
      platform_captions: platformCaptions,
      hashtags,
      status: 'draft',
    });
    setBusy(false);
    setNotice({ type: 'success', text: 'Draft saved to ZUNIVO Universal Share Studio.' });
    loadStudio();
  };

  const handlePublishToZunivo = async (dest: 'zunivo_feed' | 'zunivo_story') => {
    if (!user?.id) return;
    setBusy(true);
    const fullCaption = `${baseCaption.trim()} ${hashtagsText.trim()}`.trim();
    let mediaUrl: string | null = null;
    if (mediaFile) {
      const bucket = dest === 'zunivo_story' ? 'stories' : 'post-media';
      const path = `${user.id}/studio/${Date.now()}_${mediaFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const { error: upErr } = await supabase.storage.from(bucket).upload(path, mediaFile);
      if (!upErr) {
        const { data: signed } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60 * 24 * 30);
        mediaUrl = signed?.signedUrl ?? path;
      }
    }

    if (dest === 'zunivo_feed') {
      await supabase.from('posts').insert({
        author_id: user.id,
        post_type: mediaFile?.type.startsWith('video/') ? 'video' : mediaFile ? 'photo' : 'text',
        content: fullCaption,
        media_urls: mediaUrl ? [mediaUrl] : [],
        hashtags: hashtagsText.split(/[\s,]+/).map((h) => h.replace(/^#/, '').toLowerCase()).filter(Boolean),
        visibility: 'public',
      });
    } else {
      await supabase.from('stories').insert({
        author_id: user.id,
        story_type: mediaFile?.type.startsWith('video/') ? 'video' : mediaFile ? 'photo' : 'text',
        text_content: fullCaption,
        media_url: mediaUrl,
        privacy: 'everyone',
      });
    }

    await supabase.from('publish_history').insert({
      user_id: user.id,
      platform: dest,
      status: 'published',
      status_detail: `Published directly to ${dest.replace('_', ' ')}`,
    });
    setBusy(false);
    setNotice({ type: 'success', text: `Published cleanly to ${dest === 'zunivo_feed' ? 'ZUNIVO Feed' : 'ZUNIVO 24h Stories'}.` });
    loadStudio();
  };

  const handleNativeShare = async () => {
    const res = await shareViaNativeSheet({
      title: title || 'Shared from ZUNIVO',
      text: `${baseCaption}\n${hashtagsText}`.trim(),
      url: window.location.origin,
    });
    if (user?.id) {
      await supabase.from('publish_history').insert({
        user_id: user.id,
        platform: 'native_share_sheet',
        status: 'shared_native_sheet',
        status_detail: `Shared via ${res.method}`,
      });
      loadStudio();
    }
    setNotice({
      type: res.shared ? 'success' : 'warning',
      text: res.shared ? `Handed off to ${res.method.replace(/_/g, ' ')}.` : res.error || 'Share canceled.',
    });
  };

  const handleExternalPlatform = async (platform: string) => {
    if (!user?.id) return;
    const caption = platformCaptions[platform] || `${baseCaption} ${hashtagsText}`.trim();
    const res = await callEdgeFunction<{
      status?: string;
      message?: string;
      deepLink?: string;
      authorizedFallback?: { type: string; url?: string };
    }>('social-oauth-publish', { action: 'publish', platform, caption, shareUrl: window.location.origin }, true);

    const statusVal = res.data?.status === 'deep_link_launched' ? 'deep_link_launched' : 'blocked_oauth_not_configured';
    await supabase.from('publish_history').insert({
      user_id: user.id,
      platform,
      status: statusVal,
      status_detail: res.data?.message || res.error || 'OAuth review required',
    });
    loadStudio();

    const link = res.data?.deepLink || res.data?.authorizedFallback?.url;
    if (link) {
      window.open(link, '_blank', 'noopener,noreferrer');
    }
    setNotice({
      type: statusVal === 'deep_link_launched' ? 'info' : 'warning',
      text: res.data?.message || res.error || `Official ${platform} OAuth review required; opened authorized share flow.`,
    });
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in to access Universal Social Share Studio"
        description="Draft multi-platform photos & videos, resize aspect ratios, customize platform captions, publish to ZUNIVO Feed & Stories, share via Android Native Share Sheet, and manage authorized external accounts."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1140, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>Universal Social Share Studio</h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            Create once, adapt captions &amp; aspect ratios, publish natively to ZUNIVO, share via Android Native Share Sheet, or launch official platform workflows.
          </p>
        </div>
        <button type="button" className="z-btn z-btn-secondary" onClick={handleNativeShare}>
          <Share2 size={15} /> Native Share Sheet
        </button>
      </div>

      {notice && (
        <div className={`z-alert ${notice.type}`}>
          {notice.type === 'success' ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <AlertTriangle size={16} style={{ flexShrink: 0 }} />}
          <span style={{ fontSize: 'var(--text-xs)' }}>{notice.text}</span>
        </div>
      )}

      <div className="z-grid-2">
        {/* Composer */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Unified Content Composer</h3>
          <input className="z-input" placeholder="Campaign / Draft Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="z-textarea" rows={3} placeholder="Base caption across platforms..." value={baseCaption} onChange={(e) => setBaseCaption(e.target.value)} />
          <input className="z-input" placeholder="Hashtags (e.g. #ZUNIVO #Creator)" value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} />

          <div className="z-grid-2" style={{ gap: 8 }}>
            <div>
              <label className="z-label"><Sliders size={12} /> Aspect Ratio Preset</label>
              <select className="z-select" value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)}>
                <option value="9:16">9:16 (Clips / Reels / TikTok / Shorts)</option>
                <option value="4:5">4:5 (Instagram / Feed Portrait)</option>
                <option value="1:1">1:1 (Square Post)</option>
                <option value="16:9">16:9 (YouTube / Widescreen)</option>
              </select>
            </div>
            <div>
              <label className="z-label">Attach Photo or Video</label>
              <input type="file" accept="image/*,video/*" className="z-input" onChange={handleMediaPick} />
            </div>
          </div>

          {thumbnailPreview && (
            <img src={thumbnailPreview} alt="Studio preview" style={{ borderRadius: 12, maxHeight: 200, objectFit: 'cover' }} />
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <button type="button" className="z-btn z-btn-secondary z-btn-sm" disabled={busy} onClick={handleSaveDraft}>
              <Save size={14} /> Save Draft
            </button>
            <button type="button" className="z-btn z-btn-primary z-btn-sm" disabled={busy} onClick={() => handlePublishToZunivo('zunivo_feed')}>
              <Send size={14} /> Publish to ZUNIVO Feed
            </button>
            <button type="button" className="z-btn z-btn-primary z-btn-sm" disabled={busy} onClick={() => handlePublishToZunivo('zunivo_story')}>
              Publish to Stories
            </button>
          </div>
        </div>

        {/* Platform-Specific Captions & Official API Matrix */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Link2 size={16} /> Official OAuth Account Connections vs Native Share
          </h3>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            <strong>Official OAuth (Facebook, Instagram, TikTok):</strong> Requires Meta App Review / TikTok Developer Audit &amp; server-side OAuth credentials. ZUNIVO never fakes connected accounts or asks for external passwords. <strong>Android Native Share Sheet</strong> works immediately for sharing any ZUNIVO link or media to installed apps.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {TARGET_PLATFORMS.map((plat) => {
              const cap = capabilities.find((c) => c.platform === plat);
              return (
                <div key={plat} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ textTransform: 'capitalize', fontSize: 'var(--text-sm)' }}>{cap?.name ?? plat}</strong>
                    <span className={`z-pill ${cap?.oauthConfigured ? 'success' : cap?.supportsDeepLink ? 'info' : 'warning'}`}>
                      {cap?.oauthConfigured ? 'OAuth Connected' : cap?.supportsDeepLink ? 'Native Share / Deep Link' : 'Pending OAuth Review'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {cap?.directPublishEligible ?? 'Official OAuth credentials & platform review required for direct API publishing.'}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="z-input"
                      style={{ padding: '6px 9px', fontSize: 'var(--text-xs)' }}
                      placeholder={`Custom ${plat} caption override...`}
                      value={platformCaptions[plat] ?? ''}
                      onChange={(e) => setPlatformCaptions((p) => ({ ...p, [plat]: e.target.value }))}
                    />
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleExternalPlatform(plat)}>
                      <ExternalLink size={13} /> Share
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Drafts & Publishing History */}
      <div className="z-grid-2">
        <div className="z-card">
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 10 }}>Saved Drafts</h3>
          {drafts.length === 0 ? (
            <EmptyState title="No saved drafts" description="Save multi-platform drafts above to edit or publish later." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {drafts.map((d) => (
                <div key={d.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                  <strong>{d.title}</strong> ({d.aspect_ratio})
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{d.base_caption || 'No caption'}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="z-card">
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <History size={16} /> Publishing History
          </h3>
          {history.length === 0 ? (
            <EmptyState title="No publishing events yet" description="Every ZUNIVO publish, native share sheet handoff, and external OAuth status is transparently logged here." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {history.map((h) => (
                <div key={h.id} className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ textTransform: 'capitalize' }}>{h.platform.replace(/_/g, ' ')}</strong>
                    <div style={{ color: 'var(--text-muted)' }}>{h.status_detail}</div>
                  </div>
                  <span className={`z-pill ${h.status === 'published' ? 'success' : h.status.includes('blocked') ? 'warning' : 'info'}`}>
                    {h.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
