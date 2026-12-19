import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { errMsg, imageUrl } from './api';

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setData(await fnRef.current());
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  // data is only read inside <Loading>, after it has loaded.
  return { data: data as T, error, loading, reload, setData: setData as (v: T) => void };
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden />
      {label && <span>{label}</span>}
    </div>
  );
}

export function Loading({ loading, error, onRetry, children }: { loading: boolean; error: string | null; onRetry?: () => void; children: () => ReactNode }) {
  if (loading) return <Spinner label="Loading…" />;
  if (error)
    return (
      <Alert kind="error">
        {error} {onRetry && <button className="link" onClick={onRetry}>Try again</button>}
      </Alert>
    );
  return <>{children()}</>;
}

export function Alert({ kind = 'info', title, children }: { kind?: 'info' | 'error' | 'warn' | 'success'; title?: string; children?: ReactNode }) {
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {title && <strong>{title}</strong>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <div className="page-header">
      <div>
        {back && (
          <Link className="back-link" to={back.to}>
            ← {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="header-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'teal' | 'amber' | 'red' | 'green' }) {
  return (
    <div className={`stat ${tone ? 'stat-' + tone : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>
        ✎
      </div>
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

const STATUS: Record<string, [string, string]> = {
  draft: ['Not evaluated', 'grey'],
  evaluating: ['Evaluating…', 'blue'],
  needs_review: ['Needs review', 'amber'],
  approved: ['Approved', 'green'],
  failed: ['Evaluation failed', 'red'],
  not_submitted: ['Not submitted', 'grey'],
  in_review: ['In review', 'amber'],
  pending: ['Pending', 'grey'],
  accepted: ['Accepted', 'green'],
  edited: ['Edited by teacher', 'blue'],
  rejected: ['AI rejected', 'red'],
  confirmed: ['Mapping confirmed', 'green'],
  uncertain: ['Mapping uncertain', 'amber'],
  missing: ['Not found on sheet', 'red'],
  duplicate: ['Duplicate answers', 'red'],
};

export function Badge({ status, children, tone }: { status?: string; children?: ReactNode; tone?: string }) {
  const [label, t] = status ? (STATUS[status] ?? [status, 'grey']) : ['', tone ?? 'grey'];
  return <span className={`badge badge-${tone ?? t}`}>{children ?? label}</span>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Button({ busy, children, variant = 'primary', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  return (
    <button className={`btn btn-${variant}`} disabled={busy || rest.disabled} {...rest}>
      {busy && <span className="spinner spinner-sm" aria-hidden />}
      {children}
    </button>
  );
}

export function AuthImage({ submissionId, pageId, alt, className, onClick }: { submissionId: string; pageId: string; alt: string; className?: string; onClick?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setSrc(null);
    setFailed(false);
    imageUrl(submissionId, pageId)
      .then((u) => live && setSrc(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [submissionId, pageId]);
  if (failed) return <div className={`img-placeholder ${className ?? ''}`}>Image unavailable</div>;
  if (!src) return <div className={`img-placeholder ${className ?? ''}`}>Loading image…</div>;
  return <img src={src} alt={alt} className={className} onClick={onClick} />;
}

export const fmt = (n: number | null | undefined, d = 1) => (n === null || n === undefined ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(d));
export const fmtDate = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtDay = (ymd: string) => new Date(ymd + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const ACTION_LABELS: Record<string, string> = {
  exam_created: 'Examination created',
  answer_key_updated: 'Answer key updated',
  exam_deleted: 'Examination deleted',
  student_deleted: 'Student deleted',
  submission_created: 'Answer sheet started',
  submission_deleted: 'Answer sheet deleted',
  page_uploaded: 'Page uploaded',
  page_replaced: 'Page replaced',
  page_deleted: 'Page removed',
  pages_reordered: 'Pages reordered',
  ai_evaluated: 'Gemini evaluation',
  re_evaluated: 'Re-evaluated',
  ai_evaluation_failed: 'Evaluation failed',
  question_edited: 'Teacher edited',
  mapping_confirmed: 'Mapping confirmed',
  ai_suggestion_rejected: 'AI suggestion rejected',
  ai_suggestion_accepted: 'AI suggestion accepted',
  result_approved: 'Marks approved',
  approval_revoked: 'Approval reopened',
  retention_applied: 'Retention applied',
};
