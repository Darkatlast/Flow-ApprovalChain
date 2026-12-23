import { Check, X } from 'lucide-react';
import { ROLES, formatDateTime } from '../format.js';

export function Seal({ status, index }) {
  return (
    <span className={`seal seal-${status}`} aria-hidden="true">
      {status === 'approved' ? <Check size={14} strokeWidth={3} /> : status === 'rejected' ? <X size={14} strokeWidth={3} /> : index + 1}
    </span>
  );
}

const STATUS_TEXT = { approved: 'Approved', rejected: 'Rejected', pending: 'Waiting for a decision', waiting: 'Not started' };

/**
 * The chain, link by link. A link closes only when a signed decision exists for it.
 * `closed` marks a request that ended early, so later steps read as never reached.
 */
export function Chain({ steps, closed = false, renderExtra }) {
  return (
    <ol className="chain">
      {steps.map((step, index) => {
        const status = closed && !step.decidedAt ? 'waiting' : step.status;
        const name = step.name ?? step.decidedBy?.name;
        const onBehalfOf = step.onBehalfOf?.name ?? step.onBehalfOf;
        return (
          <li key={index} className={`link link-${status}`}>
            <Seal status={status} index={index} />
            <div className="link-body">
              <div className="link-head"><strong>{step.label}</strong><span>{ROLES[step.role]}</span></div>
              {name ? (
                <p>{STATUS_TEXT[status]} by <b>{name}</b>{onBehalfOf && <> for {onBehalfOf}</>}<br /><time dateTime={step.decidedAt}>{formatDateTime(step.decidedAt)}</time></p>
              ) : <p>{closed ? 'Not reached' : STATUS_TEXT[status]}</p>}
              {renderExtra?.(step, index)}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** One line version for lists. */
export function ChainDots({ steps, status }) {
  const done = steps.filter((s) => s.status === 'approved').length;
  const waiting = status === 'pending' && steps.find((s) => s.status === 'pending')?.label;
  const summary = `${done} of ${steps.length} approved${waiting ? `, waiting for ${waiting}` : ''}`;
  return (
    <span className="dots" role="img" aria-label={summary} title={summary}>
      {steps.map((s, i) => <i key={i} className={`dot dot-${status !== 'pending' && s.status === 'pending' ? 'waiting' : s.status}`} />)}
    </span>
  );
}
