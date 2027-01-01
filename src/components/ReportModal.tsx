import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface ReportModalProps {
  open: boolean;
  reporterId: string;
  targetType: 'user' | 'message' | 'post' | 'clip' | 'community' | 'live_stream';
  targetId: string;
  targetLabel: string;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
}

const REPORT_REASONS = [
  { value: 'harassment', label: 'Harassment or Bullying' },
  { value: 'spam', label: 'Spam or Unwanted Messages' },
  { value: 'scam', label: 'Scam, Phishing, or Fraud' },
  { value: 'impersonation', label: 'Impersonation / Fake Identity' },
  { value: 'hate_speech', label: 'Hate Speech or Abusive Content' },
  { value: 'inappropriate', label: 'Inappropriate or Unsafe Content' },
  { value: 'other', label: 'Other Violation' },
] as const;

export const ReportModal: React.FC<ReportModalProps> = ({
  open,
  reporterId,
  targetType,
  targetId,
  targetLabel,
  onClose,
  onSubmitted,
}) => {
  const [reason, setReason] = useState<string>('harassment');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await supabase.from('reports').insert({
      reporter_id: reporterId,
      target_type: targetType,
      target_id: targetId,
      reason,
      details: details.trim() || `Reported ${targetLabel} (${reason})`,
    });
    setBusy(false);
    if (error) {
      setErr(error.message);
      return;
    }
    setDetails('');
    onSubmitted(`Report submitted for ${targetLabel}. ZUNIVO Moderation will review it.`);
    onClose();
  };

  return (
    <div className="z-modal-backdrop" onClick={() => !busy && onClose()} role="dialog" aria-modal="true" aria-label="Report to ZUNIVO Moderation">
      <form className="z-modal" onSubmit={handleSubmit} onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={18} style={{ color: 'var(--status-danger)' }} /> Report {targetLabel}
          </h3>
          <button type="button" className="z-btn-icon" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={17} />
          </button>
        </div>

        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
          Reports are logged securely in the ZUNIVO Moderation Queue with your reporter ID and timestamp. Reporting does not automatically block or delete conversations.
        </p>

        {err && <div className="z-alert danger" style={{ fontSize: 'var(--text-xs)' }}>{err}</div>}

        <div>
          <label className="z-label" htmlFor="report-reason">Reason</label>
          <select id="report-reason" className="z-select" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REPORT_REASONS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="z-label" htmlFor="report-details">Additional Details (Optional)</label>
          <textarea
            id="report-details"
            className="z-textarea"
            rows={3}
            maxLength={500}
            placeholder="Describe what happened so moderators can act accurately..."
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="z-btn z-btn-danger z-btn-sm" disabled={busy}>
            <ShieldAlert size={14} /> {busy ? 'Submitting...' : 'Submit Report'}
          </button>
        </div>
      </form>
    </div>
  );
};
