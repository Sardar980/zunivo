import React, { useEffect, useState } from 'react';
import { Award, BarChart3, CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { PermissionDeniedState } from '../components/StatusViews';

const PLANS = [
  { id: 'free', name: 'Free', storage: '1 GB', features: ['E2EE Private Messaging', 'Standard Clips & Stories', 'Public Communities'] },
  { id: 'plus', name: 'Plus', storage: '25 GB', features: ['Custom Profile Themes', 'Priority Support', 'Expanded Media Uploads'] },
  { id: 'creator', name: 'Creator', storage: '100 GB', features: ['Advanced Creator Analytics', 'Advanced Post Scheduling', 'Verified Creator Tools'] },
  { id: 'business', name: 'Business', storage: '500 GB', features: ['Multi-Moderator Communities', 'Team Share Studio', 'Dedicated Support'] },
  { id: 'enterprise', name: 'Enterprise', storage: 'Custom', features: ['Custom SFU Cluster', 'SSO & Audit Exports', 'SLA & Governance'] },
];

export const CreatorHubPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [stats, setStats] = useState({ posts: 0, clips: 0, stories: 0, followers: 0, liveStreams: 0 });
  const [category, setCategory] = useState<'creator' | 'public_figure' | 'organization' | 'journalist' | 'developer'>('creator');
  const [statement, setStatement] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    Promise.all([
      supabase.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', user.id),
      supabase.from('clips').select('id', { count: 'exact', head: true }).eq('author_id', user.id),
      supabase.from('stories').select('id', { count: 'exact', head: true }).eq('author_id', user.id),
      supabase.from('follows').select('id', { count: 'exact', head: true }).eq('following_id', user.id),
      supabase.from('live_streams').select('id', { count: 'exact', head: true }).eq('host_id', user.id),
    ]).then(([p, c, s, f, l]) => {
      setStats({
        posts: p.count ?? 0,
        clips: c.count ?? 0,
        stories: s.count ?? 0,
        followers: f.count ?? 0,
        liveStreams: l.count ?? 0,
      });
    });
  }, [user?.id]);

  const handleVerificationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || statement.trim().length < 10) return;
    const { error } = await supabase.from('verification_requests').insert({
      user_id: user.id,
      category,
      statement: statement.trim(),
    });
    if (!error) {
      setSubmitted(true);
      setStatement('');
    }
  };

  if (!user) {
    return (
      <PermissionDeniedState
        title="Sign in to access ZUNIVO Creator Hub"
        description="Track real post, Clip, Story, follower, and Live analytics, submit profile verification, and inspect ZUNIVO subscription architecture."
      />
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="z-grid-4">
        {[
          { label: 'Published Posts', value: stats.posts },
          { label: 'ZUNIVO Clips', value: stats.clips },
          { label: 'Stories Posted', value: stats.stories },
          { label: 'Followers', value: stats.followers },
        ].map((kpi) => (
          <div key={kpi.label} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{kpi.label}</span>
            <span className="font-display" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{kpi.value}</span>
          </div>
        ))}
      </div>

      <div className="z-grid-2">
        <form onSubmit={handleVerificationSubmit} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Award size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Profile Verification Workflow
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            Status: <strong>{profile?.is_verified ? 'Verified Account' : 'Standard Account'}</strong>. Verification requests are reviewed by authorized ZUNIVO Administrators inside the Admin Control Center.
          </p>
          {submitted && (
            <div className="z-alert success"><CheckCircle2 size={16} /> Verification request submitted to Admin queue.</div>
          )}
          <select className="z-select" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            <option value="creator">Creator</option>
            <option value="developer">Developer / Technologist</option>
            <option value="public_figure">Public Figure</option>
            <option value="organization">Organization / Brand</option>
            <option value="journalist">Journalist</option>
          </select>
          <textarea
            className="z-textarea"
            rows={3}
            required
            minLength={10}
            placeholder="Provide verifiable identity links and creator details (min 10 characters)..."
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
          />
          <button type="submit" className="z-btn z-btn-primary">
            <ShieldCheck size={15} /> Submit Verification Request
          </button>
        </form>

        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart3 size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Creator Studio Telemetry
          </h2>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            All counts above reflect real live rows in your ZUNIVO PostgreSQL database. Current tier: <strong style={{ textTransform: 'uppercase' }}>{profile?.subscription_tier ?? 'free'}</strong>.
          </p>
          <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>
            <CreditCard size={16} style={{ flexShrink: 0 }} />
            <span>Real payments are intentionally disabled in v1.0.0 until a verified payment provider (Stripe / Google Play Billing) is configured and end-to-end transaction tested.</span>
          </div>
        </div>
      </div>

      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>
          ZUNIVO Subscription Architecture (Future Monetization)
        </h3>
        <div className="z-grid-3">
          {PLANS.map((plan) => (
            <div key={plan.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong className="font-display">{plan.name}</strong>
                <span className="z-pill">{plan.storage}</span>
              </div>
              <ul style={{ paddingLeft: 18, fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {plan.features.map((f) => <li key={f}>{f}</li>)}
              </ul>
              <button type="button" className="z-btn z-btn-secondary z-btn-sm" disabled style={{ marginTop: 'auto' }}>
                {profile?.subscription_tier === plan.id ? 'Current Plan' : 'Billing Provider Pending'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
