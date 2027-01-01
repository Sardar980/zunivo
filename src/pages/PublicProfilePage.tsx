import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  MessageSquare,
  Phone,
  Settings,
  ShieldAlert,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { BrandFooter } from '../components/BrandMark';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReportModal } from '../components/ReportModal';
import { EmptyState, LoadingBlock, UserAvatar } from '../components/StatusViews';
import type { PublicProfile, RelationshipStatus } from '../types/database';

interface PublicProfileDetail extends PublicProfile {
  relationship_status: RelationshipStatus;
  request_id: string | null;
  is_following: boolean;
  friends_count: number;
  followers_count: number;
}

export const PublicProfilePage: React.FC = () => {
  const { identifier } = useParams<{ identifier: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [profileData, setProfileData] = useState<PublicProfileDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const loadProfile = useCallback(async () => {
    if (!identifier) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await supabase.rpc('get_public_profile_by_identifier', {
      p_identifier: decodeURIComponent(identifier),
    });
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      setProfileData(null);
    } else {
      setProfileData((data as PublicProfileDetail | null) ?? null);
    }
    setLoading(false);
  }, [identifier]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const runRpc = async (fn: () => Promise<{ error: { message: string } | null }>, okText: string) => {
    if (!user) {
      navigate('/auth');
      return;
    }
    setBusy(true);
    setFeedback(null);
    const { error } = await fn();
    setBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
      return;
    }
    setFeedback({ type: 'success', text: okText });
    await loadProfile();
  };

  if (loading) {
    return (
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <LoadingBlock rows={3} />
      </div>
    );
  }

  if (!profileData) {
    return (
      <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <EmptyState
          title="Profile unavailable"
          description="This ZUNIVO profile does not exist or is currently unavailable."
          action={<Link to="/friends" className="z-btn z-btn-primary z-btn-sm">Search People</Link>}
        />
        <BrandFooter />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {feedback && (
        <div className={`z-alert ${feedback.type}`} role="status">
          {feedback.type === 'success' ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <AlertCircle size={16} style={{ flexShrink: 0 }} />}
          <span style={{ fontSize: 'var(--text-xs)' }}>{feedback.text}</span>
        </div>
      )}

      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <UserAvatar name={profileData.display_name} src={profileData.avatar_url} size={76} online={profileData.is_online} />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h1 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>
                {profileData.display_name}
              </h1>
              {profileData.is_verified && <span className="z-pill info">Verified</span>}
              {profileData.is_private && <span className="z-pill warning">Private</span>}
            </div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 2 }}>
              @{profileData.username}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <span className="z-pill font-mono">ID: {profileData.zunivo_uid}</span>
              <button
                type="button"
                className="z-btn z-btn-ghost z-btn-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(profileData.zunivo_uid);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }}
              >
                <Copy size={13} /> {copied ? 'Copied' : 'Copy ID'}
              </button>
              <span className="z-pill">{profileData.friends_count} Friends</span>
              <span className="z-pill">{profileData.followers_count} Followers</span>
            </div>
          </div>
        </div>

        {profileData.bio && (
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            {profileData.bio}
          </p>
        )}

        {/* Relationship & Communication Actions */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
          {profileData.relationship_status === 'self' ? (
            <Link to="/profile" className="z-btn z-btn-primary z-btn-sm">
              <Settings size={14} /> Edit My Profile &amp; Settings
            </Link>
          ) : (
            <>
              {profileData.relationship_status === 'none' && (
                <button
                  type="button"
                  className="z-btn z-btn-primary z-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    runRpc(
                      async () => await supabase.rpc('send_friend_request', { p_target_id: profileData.id }),
                      `Friend request sent to @${profileData.username}.`,
                    )
                  }
                >
                  <UserPlus size={14} /> Add Friend
                </button>
              )}

              {profileData.relationship_status === 'outgoing_pending' && profileData.request_id && (
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    runRpc(
                      async () =>
                        await supabase.rpc('cancel_friend_request', {
                          p_request_id: profileData.request_id,
                          p_mode: 'cancelled',
                        }),
                      'Friend request cancelled.',
                    )
                  }
                >
                  <X size={14} /> Cancel Request
                </button>
              )}

              {profileData.relationship_status === 'incoming_pending' && profileData.request_id && (
                <>
                  <button
                    type="button"
                    className="z-btn z-btn-primary z-btn-sm"
                    disabled={busy}
                    onClick={() =>
                      runRpc(
                        async () => await supabase.rpc('accept_friend_request', { p_request_id: profileData.request_id }),
                        `You are now friends with @${profileData.username}!`,
                      )
                    }
                  >
                    <Check size={14} /> Accept Request
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    disabled={busy}
                    onClick={() =>
                      runRpc(
                        async () => await supabase.rpc('reject_friend_request', { p_request_id: profileData.request_id }),
                        'Friend request declined.',
                      )
                    }
                  >
                    <X size={14} /> Reject
                  </button>
                </>
              )}

              {profileData.relationship_status === 'friends' && (
                <button
                  type="button"
                  className="z-btn z-btn-secondary z-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    runRpc(
                      async () => await supabase.rpc('unfriend_user', { p_target_id: profileData.id }),
                      `Removed @${profileData.username} from friends.`,
                    )
                  }
                >
                  <UserMinus size={14} /> Unfriend
                </button>
              )}

              {user && (
                <>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setFeedback(null);
                      const { data, error } = await supabase.rpc('start_direct_conversation', { p_target_id: profileData.id });
                      setBusy(false);
                      if (error) setFeedback({ type: 'danger', text: error.message });
                      else {
                        const cid = (data as { conversation_id?: string } | null)?.conversation_id;
                        navigate(cid ? `/chats?c=${cid}` : '/chats');
                      }
                    }}
                  >
                    <MessageSquare size={14} /> Message
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setFeedback(null);
                      const { data, error } = await supabase.rpc('start_direct_call', {
                        p_target_id: profileData.id,
                        p_call_type: 'voice_1to1',
                      });
                      setBusy(false);
                      if (error) setFeedback({ type: 'danger', text: error.message });
                      else {
                        const code = (data as { room_code?: string } | null)?.room_code;
                        navigate(code ? `/calls?room=${encodeURIComponent(code)}&autostart=1` : '/calls');
                      }
                    }}
                  >
                    <Phone size={14} /> Voice Call
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-secondary z-btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setFeedback(null);
                      const { data, error } = await supabase.rpc('start_direct_call', {
                        p_target_id: profileData.id,
                        p_call_type: 'video_1to1',
                      });
                      setBusy(false);
                      if (error) setFeedback({ type: 'danger', text: error.message });
                      else {
                        const code = (data as { room_code?: string } | null)?.room_code;
                        navigate(code ? `/calls?room=${encodeURIComponent(code)}&autostart=1` : '/calls');
                      }
                    }}
                  >
                    <Video size={14} /> Video Call
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-danger z-btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmBlockOpen(true)}
                  >
                    <Ban size={14} /> Block
                  </button>
                  <button
                    type="button"
                    className="z-btn z-btn-ghost z-btn-sm"
                    disabled={busy}
                    onClick={() => setReportOpen(true)}
                  >
                    <ShieldAlert size={14} /> Report User
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmBlockOpen}
        title={`Block @${profileData.username}?`}
        description="Blocking prevents this user from messaging you, sharing media, calling you, or sending friend requests. Your block is stored persistently until you unblock them."
        confirmLabel="Confirm Block"
        danger
        busy={busy}
        onConfirm={async () => {
          setConfirmBlockOpen(false);
          await runRpc(
            async () => await supabase.rpc('block_user', { p_target_id: profileData.id }),
            `Blocked @${profileData.username}.`,
          );
        }}
        onCancel={() => setConfirmBlockOpen(false)}
      />

      {user && (
        <ReportModal
          open={reportOpen}
          reporterId={user.id}
          targetType="user"
          targetId={profileData.id}
          targetLabel={`@${profileData.username}`}
          onClose={() => setReportOpen(false)}
          onSubmitted={(text) => setFeedback({ type: 'success', text })}
        />
      )}

      <BrandFooter />
    </div>
  );
};
