import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Clapperboard,
  Heart,
  Music,
  Scissors,
  Share2,
  Sliders,
  Upload,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fetchPublicProfilesMap } from '../lib/identity';
import { shareViaNativeSheet } from '../lib/nativeBridge';
import { EmptyState, LoadingBlock } from '../components/StatusViews';
import type { Clip } from '../types/database';

interface AudioTrack {
  id: string;
  title: string;
  artist: string;
  license_type: string;
  license_reference: string;
  duration_seconds: number;
  mood: string | null;
}

const FILTER_PRESETS: Record<string, string> = {
  none: 'none',
  cinematic: 'contrast(1.12) saturate(1.18) brightness(0.96)',
  titanium: 'grayscale(0.35) contrast(1.15)',
  vivid: 'saturate(1.45) contrast(1.06)',
  warm: 'sepia(0.22) saturate(1.2)',
};

export const ClipsPage: React.FC = () => {
  const { user } = useAuth();
  const [clips, setClips] = useState<Clip[]>([]);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);

  // Composer state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [hashtagsText, setHashtagsText] = useState('');
  const [aspectRatio, setAspectRatio] = useState<Clip['aspect_ratio']>('9:16');
  const [filterPreset, setFilterPreset] = useState('none');
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [isDraft, setIsDraft] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [{ data: clipRows }, { data: trackRows }] = await Promise.all([
      supabase.from('clips').select('*').eq('is_draft', false).order('created_at', { ascending: false }).limit(25),
      supabase.from('licensed_audio_tracks').select('*').eq('is_active', true),
    ]);
    const list = (clipRows ?? []) as unknown as Clip[];
    const profMap = await fetchPublicProfilesMap(list.map((c) => c.author_id));
    setClips(list.map((c) => ({ ...c, author: profMap[c.author_id] as unknown as Clip['author'] })));
    setTracks((trackRows ?? []) as AudioTrack[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleVideoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setVideoFile(f);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const handlePublishClip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !videoFile) return;
    setUploading(true);
    setStatus(null);

    const path = `${user.id}/clips/${Date.now()}_${videoFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: upErr } = await supabase.storage.from('clips').upload(path, videoFile);
    if (upErr) {
      setUploading(false);
      setStatus(`Upload error: ${upErr.message}`);
      return;
    }

    const { data: signed } = await supabase.storage.from('clips').createSignedUrl(path, 60 * 60 * 24 * 30);
    const hashtags = hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean);

    const { error: insErr } = await supabase.from('clips').insert({
      author_id: user.id,
      video_url: signed?.signedUrl ?? path,
      caption: caption.trim(),
      hashtags,
      licensed_audio_id: selectedTrackId || null,
      aspect_ratio: aspectRatio,
      trim_start_ms: trimStart * 1000,
      trim_end_ms: trimEnd * 1000,
      filter_preset: filterPreset,
      is_draft: isDraft,
    });

    setUploading(false);
    if (insErr) {
      setStatus(insErr.message);
      return;
    }
    setStatus(isDraft ? 'Saved to Clip Drafts.' : 'Clip published to ZUNIVO Clips.');
    setVideoFile(null);
    setPreviewUrl(null);
    setCaption('');
    setShowComposer(false);
    loadData();
  };

  const handleInteract = async (clip: Clip, type: 'like' | 'save') => {
    if (!user?.id) return;
    const { error } = await supabase.from('clip_interactions').insert({ clip_id: clip.id, user_id: user.id, interaction_type: type });
    if (error) {
      await supabase.from('clip_interactions').delete().eq('clip_id', clip.id).eq('user_id', user.id).eq('interaction_type', type);
    }
    loadData();
  };

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>ZUNIVO Clips</h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            Vertical short video feed with trimming, filters, aspect ratio control, drafts, and verified CC0/Original licensed audio only.
          </p>
        </div>
        {user && (
          <button type="button" className="z-btn z-btn-primary" onClick={() => setShowComposer((v) => !v)}>
            <Upload size={15} /> {showComposer ? 'Close Studio' : 'Upload Clip'}
          </button>
        )}
      </div>

      {status && (
        <div className="z-alert success">
          <CheckCircle2 size={16} />
          <span style={{ fontSize: 'var(--text-xs)' }}>{status}</span>
        </div>
      )}

      {showComposer && user && (
        <form onSubmit={handlePublishClip} className="z-card z-grid-2" style={{ alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label className="z-btn z-btn-secondary" style={{ cursor: 'pointer', width: '100%' }}>
              <Clapperboard size={16} /> {videoFile ? videoFile.name : 'Select Vertical / Short Video'}
              <input type="file" accept="video/*" hidden onChange={handleVideoPick} />
            </label>
            {previewUrl ? (
              <video
                src={previewUrl}
                controls
                style={{
                  width: '100%',
                  maxHeight: 380,
                  borderRadius: 14,
                  background: '#000',
                  filter: FILTER_PRESETS[filterPreset] ?? 'none',
                }}
              />
            ) : (
              <div className="z-card-elevated" style={{ minHeight: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
                Video preview with live filter &amp; aspect-ratio rendering
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <label className="z-label">Caption</label>
              <textarea className="z-textarea" rows={2} placeholder="Describe your Clip..." value={caption} onChange={(e) => setCaption(e.target.value)} />
            </div>
            <div>
              <label className="z-label">Hashtags</label>
              <input className="z-input" placeholder="#zunivo #creator #tech" value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} />
            </div>
            <div className="z-grid-2" style={{ gap: 8 }}>
              <div>
                <label className="z-label"><Sliders size={12} /> Aspect Ratio</label>
                <select className="z-select" value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as Clip['aspect_ratio'])}>
                  <option value="9:16">9:16 Full Vertical</option>
                  <option value="4:5">4:5 Portrait</option>
                  <option value="1:1">1:1 Square</option>
                  <option value="16:9">16:9 Widescreen</option>
                </select>
              </div>
              <div>
                <label className="z-label">Filter Preset</label>
                <select className="z-select" value={filterPreset} onChange={(e) => setFilterPreset(e.target.value)}>
                  {Object.keys(FILTER_PRESETS).map((k) => (
                    <option key={k} value={k}>{k.charAt(0).toUpperCase() + k.slice(1)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="z-grid-2" style={{ gap: 8 }}>
              <div>
                <label className="z-label"><Scissors size={12} /> Trim Start (sec)</label>
                <input type="number" min={0} max={300} className="z-input" value={trimStart} onChange={(e) => setTrimStart(Number(e.target.value))} />
              </div>
              <div>
                <label className="z-label">Trim End (sec)</label>
                <input type="number" min={1} max={300} className="z-input" value={trimEnd} onChange={(e) => setTrimEnd(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="z-label"><Music size={12} /> Licensed Audio Track (Royalty-Free / ZUNIVO Original Only)</label>
              <select className="z-select" value={selectedTrackId} onChange={(e) => setSelectedTrackId(e.target.value)}>
                <option value="">Original Video Audio</option>
                {tracks.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.title} — {tr.artist} ({tr.license_type} • {tr.license_reference})
                  </option>
                ))}
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
              <input type="checkbox" checked={isDraft} onChange={(e) => setIsDraft(e.target.checked)} />
              Save as Draft (private until ready)
            </label>
            <button type="submit" className="z-btn z-btn-primary" disabled={!videoFile || uploading}>
              {uploading ? 'Uploading Clip...' : isDraft ? 'Save Draft' : 'Publish Clip'}
            </button>
          </div>
        </form>
      )}

      {/* Vertical Snap-Scrolling Clip Feed */}
      {loading ? (
        <LoadingBlock rows={2} />
      ) : clips.length === 0 ? (
        <EmptyState
          icon={<Clapperboard size={32} />}
          title="No published Clips yet"
          description="Upload a real vertical video with ZUNIVO's trim, filter, and licensed audio tools to publish the first Clip."
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
            gap: 16,
          }}
        >
          {clips.map((clip) => (
            <div key={clip.id} className="z-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#000', aspectRatio: '9 / 14' }}>
                <video
                  src={clip.video_url}
                  controls
                  playsInline
                  loop
                  style={{ width: '100%', height: '100%', objectFit: 'cover', filter: FILTER_PRESETS[clip.filter_preset] ?? 'none' }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>@{clip.author?.username ?? 'creator'}</span>
                <span className="z-pill">{clip.aspect_ratio}</span>
              </div>
              {clip.caption && <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{clip.caption}</p>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleInteract(clip, 'like')}>
                  <Heart size={14} /> {clip.likes_count}
                </button>
                <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleInteract(clip, 'save')}>
                  <Bookmark size={14} /> {clip.saves_count}
                </button>
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  onClick={() => shareViaNativeSheet({ title: 'ZUNIVO Clip', text: clip.caption, url: window.location.href })}
                >
                  <Share2 size={14} /> Share
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
