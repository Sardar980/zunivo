import React, { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, Flag, Shield, Sliders, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { BrandFooter } from '../components/BrandMark';
import { PermissionDeniedState } from '../components/StatusViews';
import type { Profile } from '../types/database';

interface FlagRow {
  key: string;
  enabled: boolean;
  description: string | null;
}

interface ReportRow {
  id: string;
  target_type: string;
  target_id: string;
  reason: string;
  details: string;
  status: string;
  created_at: string;
}

export const AdminDashboardPage: React.FC = () => {
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'super_admin' || profile?.role === 'moderator';

  const [users, setUsers] = useState<Profile[]>([]);
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [flags, setFlags] = useState<FlagRow[]>([]);
  const [auditCount, setAuditCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    const [uRes, rRes, fRes, aRes] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(30),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(30),
      supabase.from('feature_flags').select('*').order('key'),
      supabase.from('audit_logs').select('id', { count: 'exact', head: true }),
    ]);
    setUsers((uRes.data ?? []) as Profile[]);
    setReports((rRes.data ?? []) as ReportRow[]);
    setFlags((fRes.data ?? []) as FlagRow[]);
    setAuditCount(aRes.count ?? 0);
  }, [isAdmin]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  if (!user || !isAdmin) {
    return (
      <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PermissionDeniedState
          title="Super Admin & Moderation RBAC Enforced"
          description="Only accounts with role 'moderator' or 'super_admin' in PostgreSQL (enforced by Row-Level Security via private.is_admin()) can access ZUNIVO Admin Control Center tools."
        />
        <BrandFooter />
      </div>
    );
  }

  const toggleFlag = async (flag: FlagRow) => {
    await supabase.from('feature_flags').update({ enabled: !flag.enabled, updated_by: user.id }).eq('key', flag.key);
    await supabase.from('audit_logs').insert({ actor_id: user.id, action: 'toggle_feature_flag', target_type: 'feature_flag', target_id: flag.key, metadata: { enabled: !flag.enabled } });
    setNotice(`Feature flag "${flag.key}" set to ${!flag.enabled}.`);
    loadAdminData();
  };

  const resolveReport = async (rep: ReportRow, status: 'resolved' | 'dismissed') => {
    await supabase.from('reports').update({ status, reviewed_by: user.id }).eq('id', rep.id);
    await supabase.from('moderation_actions').insert({
      moderator_id: user.id,
      report_id: rep.id,
      target_type: rep.target_type,
      target_id: rep.target_id,
      action: status === 'dismissed' ? 'dismiss_report' : 'warn',
    });
    setNotice(`Report marked ${status}.`);
    loadAdminData();
  };

  const toggleVerifyUser = async (target: Profile) => {
    await supabase.from('profiles').update({ is_verified: !target.is_verified }).eq('id', target.id);
    await supabase.from('audit_logs').insert({ actor_id: user.id, action: 'toggle_verify_user', target_type: 'profile', target_id: target.id });
    loadAdminData();
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Shield size={20} style={{ color: 'var(--brand-cobalt-bright)' }} /> ZUNIVO Super Admin Control Center
        </h2>
        <span className="z-pill success">Role: {profile.role}</span>
      </div>

      {notice && <div className="z-alert success"><CheckCircle2 size={16} /> <span style={{ fontSize: 'var(--text-xs)' }}>{notice}</span></div>}

      <div className="z-grid-4">
        <div className="z-card"><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Registered Users</div><div className="font-display" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{users.length}</div></div>
        <div className="z-card"><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Open Reports</div><div className="font-display" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{reports.filter((r) => r.status === 'open').length}</div></div>
        <div className="z-card"><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Feature Flags</div><div className="font-display" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{flags.length}</div></div>
        <div className="z-card"><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Audit Events</div><div className="font-display" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{auditCount}</div></div>
      </div>

      <div className="z-grid-2">
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Users size={16} /> User Management &amp; Verification
          </h3>
          {users.map((u) => (
            <div key={u.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
              <div>
                <strong>{u.display_name}</strong> (@{u.username}) • {u.role}
              </div>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => toggleVerifyUser(u)}>
                {u.is_verified ? 'Unverify' : 'Verify'}
              </button>
            </div>
          ))}
        </div>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Flag size={16} /> Reports &amp; Moderation Queue
          </h3>
          {reports.length === 0 ? (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>No reports in queue.</div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="z-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 'var(--text-xs)' }}>
                <div>
                  <strong>{r.target_type}</strong> — {r.reason} ({r.status})
                  <div style={{ color: 'var(--text-muted)' }}>{r.details}</div>
                </div>
                {r.status === 'open' && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="z-btn z-btn-primary z-btn-sm" onClick={() => resolveReport(r, 'resolved')}>Resolve</button>
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => resolveReport(r, 'dismissed')}>Dismiss</button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Sliders size={16} /> Platform Feature Flags &amp; Operational Health <Activity size={14} />
        </h3>
        <div className="z-grid-3">
          {flags.map((f) => (
            <div key={f.key} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'var(--text-xs)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong className="font-mono">{f.key}</strong>
                <button type="button" className={`z-pill ${f.enabled ? 'success' : 'warning'}`} onClick={() => toggleFlag(f)}>
                  {f.enabled ? 'ENABLED' : 'OFF'}
                </button>
              </div>
              <div style={{ color: 'var(--text-muted)' }}>{f.description}</div>
            </div>
          ))}
        </div>
      </div>

      <BrandFooter />
    </div>
  );
};
