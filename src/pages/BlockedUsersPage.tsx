import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Eye,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { BrandFooter } from '../components/BrandMark';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReportModal } from '../components/ReportModal';
import { EmptyState, LoadingBlock, PermissionDeniedState, UserAvatar } from '../components/StatusViews';
import type { BlockedDirectoryEntry, FriendDirectoryUser } from '../types/database';

type BlockSectionTab = 'blocked' | 'blacklist';

const BLOCK_REASONS = [
  { value: 'unwanted_contact', label: 'Unwanted Contact' },
  { value: 'spam', label: 'Spam or Promotions' },
  { value: 'harassment', label: 'Harassment or Abuse' },
  { value: 'scam', label: 'Scam or Phishing' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Other' },
] as const;

export const BlockedUsersPage: React.FC = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab: BlockSectionTab = searchParams.get('tab') === 'blacklist' ? 'blacklist' : 'blocked';

  const [section, setSection] = useState<BlockSectionTab>(initialTab);
  const [blockedList, setBlockedList] = useState<BlockedDirectoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterQuery, setFilterQuery] = useState('');

  // Blacklist lookup state (search non-blocked users to add to blacklist)
  const [addQuery, setAddQuery] = useState('');
  const [addSearching, setAddSearching] = useState(false);
  const [addCandidates, setAddCandidates] = useState<FriendDirectoryUser[]>([]);
  const [selectedReason, setSelectedReason] = useState<string>('unwanted_contact');

  // Detail & Confirmation Modals
  const [inspectEntry, setInspectEntry] = useState<BlockedDirectoryEntry | null>(null);
  const [confirmUnblock, setConfirmUnblock] = useState<BlockedDirectoryEntry | null>(null);
  const [confirmBlockTarget, setConfirmBlockTarget] = useState<FriendDirectoryUser | null>(null);
  const [reportTarget, setReportTarget] = useState<{ id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger' | 'info'; text: string } | null>(null);

  const loadBlocked = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await supabase.rpc('get_blocked_users_directory');
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
    } else {
      setBlockedList((data ?? []) as BlockedDirectoryEntry[]);
    }
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    loadBlocked();
  }, [loadBlocked]);

  useEffect(() => {
    const param = searchParams.get('tab');
    if (param === 'blacklist' || param === 'blocked') {
      setSection(param);
    }
  }, [searchParams]);

  // Debounced server-side directory lookup for adding users directly to Blacklist
  useEffect(() => {
    if (!user?.id || section !== 'blacklist') return;
    const trimmed = addQuery.trim();
    if (trimmed.replace(/^@+/, '').length < 2 && !/^ZNV-[A-Z0-9]{6,16}$/i.test(trimmed)) {
      setAddCandidates([]);
      setAddSearching(false);
      return;
    }
    let active = true;
    const t = setTimeout(async () => {
      setAddSearching(true);
      const { data } = await supabase.rpc('search_users_directory', { p_query: trimmed, p_limit: 10 });
      if (active) {
        setAddCandidates((data ?? []) as FriendDirectoryUser[]);
        setAddSearching(false);
      }
    }, 260);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [addQuery, section, user?.id]);

  const filteredBlocked = useMemo(() => {
    const q = filterQuery.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return blockedList;
    return blockedList.filter(
      (b) =>
        b.profile.display_name.toLowerCase().includes(q) ||
        b.profile.username.toLowerCase().includes(q) ||
        b.profile.zunivo_uid.toLowerCase().includes(q) ||
        (b.reason || '').toLowerCase().includes(q),
    );
  }, [blockedList, filterQuery]);

  const switchSection = (next: BlockSectionTab) => {
    setSection(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const executeUnblock = async () => {
    if (!confirmUnblock) return;
    setBusy(true);
    setFeedback(null);
    const { error } = await supabase.rpc('unblock_user', { p_target_id: confirmUnblock.profile.id });
    setBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
    } else {
      setFeedback({
        type: 'success',
        text: `Unblocked @${confirmUnblock.profile.username}. Previously deleted conversations remain deleted.`,
      });
      setInspectEntry(null);
      await loadBlocked();
    }
    setConfirmUnblock(null);
  };

  const executeBlock = async () => {
    if (!confirmBlockTarget) return;
    setBusy(true);
    setFeedback(null);
    const { error } = await supabase.rpc('block_user', {
      p_target_id: confirmBlockTarget.id,
      p_reason: selectedReason,
    });
    setBusy(false);
    if (error) {
      setFeedback({ type: 'danger', text: error.message });
    } else {
      setFeedback({
        type: 'success',
        text: `Added @${confirmBlockTarget.username} to your Blacklist. Messaging, media, calls, and friend requests are blocked server-side.`,
      });
      setAddQuery('');
      setAddCandidates([]);
      await loadBlocked();
    }
    setConfirmBlockTarget(null);
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 940, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PermissionDeniedState
          title="Sign in to manage Blocked Users & Blacklist"
          description="ZUNIVO enforces blocks server-side via PostgreSQL RLS and persists your block list securely across sessions and devices."
        />
        <BrandFooter />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 980, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header Banner */}
      <div className="z-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldOff size={20} style={{ color: 'var(--status-danger)' }} /> Blocked Users &amp; Blacklist Center
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 4 }}>
            Enforced server-side across direct messages, chat media, voice/video calls, search, and friend requests. Blocking, deleting chats, and unblocking are completely independent actions.
          </p>
        </div>
        <span className="z-pill danger">{blockedList.length} Blocked</span>
      </div>

      {/* Dedicated Section Switcher: Blocked Users vs Blacklist Management */}
      <div className="z-hscroll" style={{ gap: 8 }}>
        <button
          type="button"
          className={`z-btn z-btn-sm ${section === 'blocked' ? 'z-btn-primary' : 'z-btn-secondary'}`}
          onClick={() => switchSection('blocked')}
        >
          <UserX size={14} /> Blocked Users ({blockedList.length})
        </button>
        <button
          type="button"
          className={`z-btn z-btn-sm ${section === 'blacklist' ? 'z-btn-primary' : 'z-btn-secondary'}`}
          onClick={() => switchSection('blacklist')}
        >
          <Ban size={14} /> Blacklist Management
        </button>
      </div>

      {feedback && (
        <div className={`z-alert ${feedback.type}`} role="status">
          {feedback.type === 'success' ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <AlertCircle size={16} style={{ flexShrink: 0 }} />}
          <span style={{ fontSize: 'var(--text-xs)', flex: 1 }}>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}

      {/* SECTION 1: BLOCKED USERS LIST */}
      {section === 'blocked' && (
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
              Blocked Users
            </h3>
            <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--text-muted)' }} />
              <input
                type="search"
                className="z-input"
                style={{ paddingLeft: 32 }}
                placeholder="Search blocked users by @username or ID..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
            </div>
          </div>

          {loading ? (
            <LoadingBlock rows={2} />
          ) : filteredBlocked.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck size={28} />}
              title={blockedList.length === 0 ? 'No blocked users' : 'No matching blocked accounts'}
              description={
                blockedList.length === 0
                  ? 'You have not blocked anyone. Use Blacklist Management or any user profile/chat to block unwanted accounts.'
                  : `No blocked user matches "${filterQuery.trim()}".`
              }
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredBlocked.map((entry) => (
                <div
                  key={entry.block_id}
                  className="z-card-elevated"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12 }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <UserAvatar name={entry.profile.display_name} src={entry.profile.avatar_url} size={42} />
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                        {entry.profile.display_name}
                      </div>
                      <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        @{entry.profile.username} • <span className="font-mono">{entry.profile.zunivo_uid}</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                        Blocked {new Date(entry.blocked_at).toLocaleDateString()} • Reason: <span style={{ textTransform: 'capitalize' }}>{(entry.reason || 'blocked').replace(/_/g, ' ')}</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setInspectEntry(entry)}>
                      <Eye size={13} /> Details
                    </button>
                    <button
                      type="button"
                      className="z-btn z-btn-danger z-btn-sm"
                      onClick={() => setReportTarget({ id: entry.profile.id, label: `@${entry.profile.username}` })}
                    >
                      <ShieldAlert size={13} /> Report
                    </button>
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setConfirmUnblock(entry)}>
                      Unblock
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: BLACKLIST MANAGEMENT */}
      {section === 'blacklist' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Add User Directly to Blacklist */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Ban size={16} style={{ color: 'var(--status-danger)' }} /> Add Account to Blacklist
            </h3>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              Search by @username or exact permanent ZUNIVO ID (ZNV-...) to immediately blacklist an account, cancel pending requests, and sever messaging &amp; calling permissions.
            </p>
            <div className="z-grid-2" style={{ gap: 10 }}>
              <div>
                <label className="z-label" htmlFor="blacklist-user-search">Find User</label>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--text-muted)' }} />
                  <input
                    id="blacklist-user-search"
                    type="search"
                    className="z-input"
                    style={{ paddingLeft: 32 }}
                    placeholder="@username or exact ZNV-..."
                    value={addQuery}
                    onChange={(e) => setAddQuery(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="z-label" htmlFor="blacklist-reason">Blacklist Reason</label>
                <select
                  id="blacklist-reason"
                  className="z-select"
                  value={selectedReason}
                  onChange={(e) => setSelectedReason(e.target.value)}
                >
                  {BLOCK_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {addSearching && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Searching directory...</div>}

            {addCandidates.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {addCandidates.map((u) => (
                  <div
                    key={u.id}
                    className="z-card-elevated"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: 10 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <UserAvatar name={u.display_name} src={u.avatar_url} size={36} />
                      <div style={{ minWidth: 0 }}>
                        <div className="truncate" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{u.display_name}</div>
                        <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                          @{u.username} • <span className="font-mono">{u.zunivo_uid}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="z-btn z-btn-danger z-btn-sm"
                      onClick={() => setConfirmBlockTarget(u)}
                    >
                      <Ban size={13} /> Add to Blacklist
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Backend Enforcement Summary */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={16} style={{ color: 'var(--status-success)' }} /> Server-Side Blacklist Protections
            </h3>
            <div className="z-grid-3" style={{ gap: 10 }}>
              <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                <strong>Messaging &amp; Chat Media</strong>
                <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
                  Database RLS blocks new direct chats, messages, and chat-media uploads from blacklisted users.
                </div>
              </div>
              <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                <strong>Voice &amp; Video Calls</strong>
                <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
                  Server RPCs reject 1:1 call initiation and room-code joins between blocked accounts.
                </div>
              </div>
              <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)' }}>
                <strong>Persistent Across Sessions</strong>
                <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
                  Blacklist records stay stored in PostgreSQL after logout/login and are never cleared by chat deletion.
                </div>
              </div>
            </div>
          </div>

          {/* Full Blacklist Audit Table */}
          <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>
                Active Blacklist Records ({blockedList.length})
              </h3>
              <input
                type="search"
                className="z-input"
                style={{ maxWidth: 280 }}
                placeholder="Filter blacklist..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
            </div>

            {filteredBlocked.length === 0 ? (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', padding: 12 }}>
                No blacklisted accounts found.
              </div>
            ) : (
              filteredBlocked.map((entry) => (
                <div
                  key={entry.block_id}
                  className="z-card-elevated"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: 10 }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                      {entry.profile.display_name} <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>@{entry.profile.username}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      ID: <span className="font-mono">{entry.profile.zunivo_uid}</span> • Reason: {(entry.reason || 'blocked').replace(/_/g, ' ')} • {new Date(entry.blocked_at).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => setInspectEntry(entry)}>Profile</button>
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => setConfirmUnblock(entry)}>Remove</button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Permitted Profile Details Drawer/Modal for Blocked User */}
      {inspectEntry && (
        <div className="z-modal-backdrop" onClick={() => setInspectEntry(null)} role="dialog" aria-modal="true" aria-label="Blocked User Profile Details">
          <div className="z-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700 }}>Blocked Account Details</h3>
              <button type="button" className="z-btn-icon" onClick={() => setInspectEntry(null)} aria-label="Close"><X size={17} /></button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <UserAvatar name={inspectEntry.profile.display_name} src={inspectEntry.profile.avatar_url} size={56} />
              <div style={{ minWidth: 0 }}>
                <div className="font-display truncate" style={{ fontWeight: 800, fontSize: 'var(--text-base)' }}>{inspectEntry.profile.display_name}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>@{inspectEntry.profile.username}</div>
                <div className="font-mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{inspectEntry.profile.zunivo_uid}</div>
              </div>
            </div>
            <div className="z-card-elevated" style={{ fontSize: 'var(--text-xs)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div><strong>Privacy:</strong> {inspectEntry.profile.is_private ? 'Private account (bio hidden per privacy rules)' : 'Public profile'}</div>
              {!inspectEntry.profile.is_private && inspectEntry.profile.bio && (
                <div><strong>Bio:</strong> {inspectEntry.profile.bio}</div>
              )}
              <div><strong>Blocked On:</strong> {new Date(inspectEntry.blocked_at).toLocaleString()}</div>
              <div><strong>Reason:</strong> {(inspectEntry.reason || 'blocked').replace(/_/g, ' ')}</div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="z-btn z-btn-danger z-btn-sm"
                onClick={() => {
                  const t = inspectEntry;
                  setInspectEntry(null);
                  setReportTarget({ id: t.profile.id, label: `@${t.profile.username}` });
                }}
              >
                <ShieldAlert size={13} /> Report
              </button>
              <button
                type="button"
                className="z-btn z-btn-secondary z-btn-sm"
                onClick={() => setConfirmUnblock(inspectEntry)}
              >
                Unblock User
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={Boolean(confirmUnblock)}
        title={`Unblock @${confirmUnblock?.profile.username ?? ''}?`}
        description="They will be able to find your public profile or send requests according to your privacy settings. Previously deleted conversations will NOT be restored."
        confirmLabel="Unblock User"
        busy={busy}
        onConfirm={executeUnblock}
        onCancel={() => setConfirmUnblock(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmBlockTarget)}
        title={`Block & Blacklist @${confirmBlockTarget?.username ?? ''}?`}
        description="This removes any existing friendship, cancels pending requests, and immediately blocks messaging, media sharing, and voice/video calls server-side. Existing chat history will not be deleted unless you delete it separately."
        confirmLabel="Confirm Block"
        danger
        busy={busy}
        onConfirm={executeBlock}
        onCancel={() => setConfirmBlockTarget(null)}
      />

      {reportTarget && (
        <ReportModal
          open
          reporterId={user.id}
          targetType="user"
          targetId={reportTarget.id}
          targetLabel={reportTarget.label}
          onClose={() => setReportTarget(null)}
          onSubmitted={(text) => setFeedback({ type: 'success', text })}
        />
      )}

      <BrandFooter />
    </div>
  );
};
