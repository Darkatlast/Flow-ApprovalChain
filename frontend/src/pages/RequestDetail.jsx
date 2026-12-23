import { ArrowLeft, Check, Download, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api.js';
import { CATEGORIES, actionLabel, formatDateTime, formatMoney, isAlarming } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Chain } from '../ui/Chain.jsx';
import { CheckList } from '../ui/CheckList.jsx';
import { DecisionDialog } from '../ui/DecisionDialog.jsx';
import { DocumentViewer } from '../ui/DocumentViewer.jsx';
import { Button, Card, CopyButton, Dialog, ErrorNotice, Facts, Hash, LevelBadge, Loaded, Notice, StatusBadge } from '../ui/index.jsx';

function DecisionPanel({ request, onDecide }) {
  const { config } = useSession();
  const { permission } = request;
  if (request.status !== 'pending') return null;
  if (permission.allowed) {
    return (
      <Card title="Your decision" className="card-accent">
        <p className="muted">{permission.onBehalfOf ? `You are standing in for ${permission.onBehalfOf}.` : 'Read the document, then decide.'}</p>
        <div className="actions actions-even">
          <Button icon={Check} onClick={() => onDecide('approve')}>Approve</Button>
          <Button variant="danger-outline" icon={X} onClick={() => onDecide('reject')}>Reject</Button>
        </div>
      </Card>
    );
  }
  if (!permission.separation) return null;
  return (
    <Notice tone="warning" title="You cannot decide this request">
      {permission.reason}
      {config.demoMode && <p><button type="button" className="text-button" onClick={() => onDecide('approve')}>Try anyway</button> to see how the platform reacts (demo only).</p>}
    </Notice>
  );
}

function Verification({ request }) {
  const load = useLoad(`/requests/${request.id}/verify`);
  const link = `${location.origin}/verify/${request.publicId}`;
  return (
    <Card title="Proof">
      <Loaded load={load}>
        {(v) => (
          <>
            {v.ok
              ? <Notice tone="success" title="Every check passes">Recomputed just now from the stored evidence.</Notice>
              : <Notice tone="danger" title="This record has been changed">At least one check fails. Do not rely on it.</Notice>}
            <details open={!v.ok}><summary>{v.checks.length} checks</summary><CheckList checks={v.checks} /></details>
          </>
        )}
      </Loaded>
      {['approved', 'rejected'].includes(request.status) && (
        <>
          <a className="button button-secondary" href={`/api/requests/${request.id}/evidence`} download><Download size={16} aria-hidden="true" />Download evidence pack</a>
          <div className="share"><Link to={`/verify/${request.publicId}`} target="_blank"><ShieldCheck size={16} aria-hidden="true" />Public verification page</Link><CopyButton value={link} label="verification link" /></div>
        </>
      )}
    </Card>
  );
}

function Activity({ id }) {
  const load = useLoad(`/requests/${id}/activity`);
  return (
    <Card title="Activity">
      <Loaded load={load}>
        {({ events }) => (
          <ol className="activity">
            {events.map((e) => (
              <li key={e.seq} className={isAlarming(e.action) ? 'activity-alarm' : ''}>
                <span>{e.actor && <b>{e.actor}</b>} {actionLabel(e.action)}</span>
                <small><time dateTime={e.ts}>{formatDateTime(e.ts)}</time><span title={e.hash}>Audit entry {e.seq}</span></small>
              </li>
            ))}
          </ol>
        )}
      </Loaded>
    </Card>
  );
}

function StepExtra({ step }) {
  return (
    <>
      {step.comment && <blockquote>{step.comment}</blockquote>}
      {step.timestamp && <p className="fine">Confirmed with {step.mfaMethod}, timestamp {step.timestamp.serial}</p>}
      {step.risk && <p className="fine">From {step.ip}, risk {step.risk.score} <LevelBadge level={step.risk.level} /></p>}
    </>
  );
}

function WithdrawDialog({ id, onClose, onDone }) {
  const { run, busy, error } = useAction(async () => { await api.post(`/requests/${id}/withdraw`); onDone(); });
  return (
    <Dialog title="Withdraw this request?" onClose={onClose}>
      <div className="stack">
        <p>Nobody will be able to approve it any more. You can submit it again as a new request.</p>
        <ErrorNotice error={error} />
        <div className="actions"><Button variant="danger" busy={busy} onClick={run}>Withdraw</Button><Button variant="quiet" onClick={onClose}>Keep it</Button></div>
      </div>
    </Dialog>
  );
}

export function RequestDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const load = useLoad(`/requests/${id}`);
  const [deciding, setDeciding] = useState(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [version, setVersion] = useState(0); // bumping it reloads the proof and the activity list
  const refresh = () => { setDeciding(null); setWithdrawing(false); load.reload(); setVersion((v) => v + 1); };
  useTitle(load.data?.ref ?? 'Request');

  return (
    <Loaded load={load} rows={8}>
      {(r) => (
        <>
          <Link className="back" to="/requests"><ArrowLeft size={16} aria-hidden="true" />Requests</Link>
          <header className="page-head">
            <div><p className="eyebrow">{r.ref}</p><h1>{r.title}</h1></div>
            <div className="page-action">{r.amount !== null && <span className="amount">{formatMoney(r.amount, r.currency)}</span>}<StatusBadge status={r.status} /></div>
          </header>
          <div className="split split-detail">
            <div className="column">
              <DocumentViewer id={r.id} document={r.document} />
              <Card title="Details">
                <p className="description">{r.description}</p>
                <Facts items={[
                  ['Submitted by', `${r.submittedBy.name}, ${r.department}`],
                  ['Submitted', formatDateTime(r.createdAt)],
                  ['Category', CATEGORIES[r.category]],
                  ['Policy', `${r.policy.name}, version ${r.policy.version}`],
                  ['Document SHA-256', <Hash key="d" value={r.document.sha256} label="document hash" />],
                  ['Content hash', <Hash key="c" value={r.contentHash} label="content hash" />],
                ]} />
                {r.status === 'pending' && r.submittedBy.id === user.id && <Button variant="secondary" onClick={() => setWithdrawing(true)}>Withdraw this request</Button>}
              </Card>
              <Activity key={version} id={r.id} />
            </div>
            <div className="column">
              <DecisionPanel request={r} onDecide={setDeciding} />
              <Card title="Approval chain"><Chain steps={r.steps} closed={r.status !== 'pending'} renderExtra={(s) => <StepExtra step={s} />} /></Card>
              <Verification key={version} request={r} />
            </div>
          </div>
          {deciding && <DecisionDialog request={r} decision={deciding} onClose={refresh} />}
          {withdrawing && <WithdrawDialog id={r.id} onClose={() => setWithdrawing(false)} onDone={refresh} />}
        </>
      )}
    </Loaded>
  );
}
