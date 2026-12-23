import { AlertTriangle, Check, CircleCheck, Copy, Info, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { STATUSES } from '../format.js';

export function Button({ variant = 'primary', busy = false, disabled = false, icon: Icon, children, className = '', ...props }) {
  return (
    <button type="button" className={`button button-${variant} ${className}`} disabled={busy || disabled} {...props}>
      {busy ? <span className="spinner spinner-small" /> : Icon && <Icon size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}

const NOTICE_ICONS = { info: Info, success: CircleCheck, warning: AlertTriangle, danger: AlertTriangle };

export function Notice({ tone = 'info', title, children, action }) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={`notice notice-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <div className="notice-body">{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
      {action}
    </div>
  );
}

export const ErrorNotice = ({ error }) => error && <Notice tone="danger">{error.message}</Notice>;

/** Label, control and hint, wired together for screen readers. `children` receives the ids. */
export function Field({ label, hint, optional, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}{optional && <span className="optional"> (optional)</span>}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

export const Input = ({ label, hint, optional, className = '', ...props }) => (
  <Field label={label} hint={hint} optional={optional}>{(ids) => <input className={`control ${className}`} {...ids} {...props} />}</Field>
);

export const Select = ({ label, hint, options, ...props }) => (
  <Field label={label} hint={hint}>
    {(ids) => (
      <select className="control" {...ids} {...props}>
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    )}
  </Field>
);

export const Textarea = ({ label, hint, optional, ...props }) => (
  <Field label={label} hint={hint} optional={optional}>{(ids) => <textarea className="control" rows={4} {...ids} {...props} />}</Field>
);

export function Badge({ tone = 'neutral', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const STATUS_TONES = { pending: 'progress', approved: 'good', rejected: 'bad', withdrawn: 'neutral' };
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONES[status]}>{STATUSES[status]}</Badge>;

const LEVEL_TONES = { low: 'good', medium: 'warn', high: 'bad' };
export const LevelBadge = ({ level }) => <Badge tone={LEVEL_TONES[level]}>{level[0].toUpperCase() + level.slice(1)}</Badge>;

export function Card({ title, action, children, className = '', flush = false }) {
  return (
    <section className={`card ${flush ? 'card-flush' : ''} ${className}`}>
      {(title || action) && <header className="card-head"><h2>{title}</h2>{action}</header>}
      {children}
    </section>
  );
}

export function PageHead({ title, children, action }) {
  return (
    <header className="page-head">
      <div><h1>{title}</h1>{children && <p>{children}</p>}</div>
      {action && <div className="page-action">{action}</div>}
    </header>
  );
}

export function Empty({ title, children, action }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

/** Skeleton while loading, an error with a retry when it fails, otherwise the content. */
export function Loaded({ load, children, rows = 4 }) {
  if (load.data) return children(load.data);
  if (load.error) return <Notice tone="danger" title="This could not be loaded" action={<Button variant="secondary" onClick={load.reload}>Try again</Button>}>{load.error.message}</Notice>;
  return <div className="skeleton" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <span key={i} />)}</div>;
}

/** Built on the native dialog: focus stays inside, Escape closes, the page behind is inert. */
export function Dialog({ title, onClose, children, wide = false, locked = false }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref} className={`dialog ${wide ? 'dialog-wide' : ''}`} aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (!locked) onClose(); }}
    >
      <header className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        {!locked && <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>}
      </header>
      {children}
    </dialog>
  );
}

export function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button type="button" className="icon-button" onClick={copy} aria-label={copied ? 'Copied' : `Copy ${label}`} title={copied ? 'Copied' : `Copy ${label}`}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

export function Hash({ value, label = 'hash', short = false }) {
  return (
    <span className="hash">
      <code title={value}>{short ? `${value.slice(0, 10)}…${value.slice(-6)}` : value}</code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

export function Facts({ items }) {
  return <dl className="facts">{items.filter(Boolean).map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>;
}
