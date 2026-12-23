import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { ROLES, formatAgo, formatDateTime } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { ActivityChart } from '../ui/ActivityChart.jsx';
import { Badge, Button, Card, Dialog, Empty, ErrorNotice, Facts, LevelBadge, Loaded, PageHead, Textarea } from '../ui/index.jsx';
import { IntegrityCheck } from '../ui/IntegrityCheck.jsx';

function ReviewDialog({ alert, onClose, onSaved }) {
  const [note, setNote] = useState('');
  const { run, busy, error } = useAction(async (outcome) => { await api.post(`/security/alerts/${alert.id}/review`, { outcome, note }); onSaved(); });
  return (
    <Dialog title="Review alert" onClose={onClose}>
      <div className="stack">
        <Facts items={[
          ['Person', `${alert.user.name}, ${ROLES[alert.user.role]}`],
          ['Request', <Link key="r" to={`/requests/${alert.requestId}`}>{alert.requestTitle} ({alert.requestRef})</Link>],
          ['First seen', formatDateTime(alert.createdAt)],
          alert.occurrences > 1 && ['Times', alert.occurrences],
        ]} />
        <ul className="signals">{alert.signals.map((s) => <li key={s.code}><span>{s.label}</span><b>+{s.weight}</b></li>)}<li><span>Score</span><span>{alert.score} <LevelBadge level={alert.level} /></span></li></ul>
        <Textarea label="What did you find?" required rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorNotice error={error} />
        <div className="actions">
          <Button busy={busy} disabled={!note.trim()} onClick={() => run('cleared')}>Nothing wrong</Button>
          <Button variant="danger-outline" busy={busy} disabled={!note.trim()} onClick={() => run('confirmed')}>Confirm as misuse</Button>
        </div>
      </div>
    </Dialog>
  );
}

const REVIEWED = { cleared: ['neutral', 'Cleared'], confirmed: ['bad', 'Misuse'] };

function AlertRow({ alert, onReview }) {
  return (
    <li className="alert-row">
      <LevelBadge level={alert.level} />
      <div>
        <strong>{alert.user.name}</strong> <span>{alert.signals.map((s) => s.label).join('. ')}</span>
        <small><Link to={`/requests/${alert.requestId}`}>{alert.requestRef}</Link>, {formatAgo(alert.lastAt)}{alert.occurrences > 1 && `, ${alert.occurrences} times`}{alert.note && `. ${alert.reviewedBy.name}: ${alert.note}`}</small>
      </div>
      {alert.status === 'open' ? <Button variant="secondary" onClick={() => onReview(alert)}>Review</Button> : <Badge tone={REVIEWED[alert.status][0]}>{REVIEWED[alert.status][1]}</Badge>}
    </li>
  );
}

function PeopleTable({ people }) {
  return (
    <div className="table-wrap">
      <table className="table table-stack">
        <thead><tr><th>Person</th><th className="num">Alerts</th><th>Score</th></tr></thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id}>
              <td data-label="Person">{p.name}<small>{ROLES[p.role]}{p.department !== ROLES[p.role] && `, ${p.department}`}</small></td><td data-label="Alerts" className="num">{p.alerts}</td>
              <td data-label="Score"><span className="meter-row"><span className={`meter meter-${p.level}`} role="meter" aria-label={`Risk score of ${p.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.score}><i style={{ width: `${p.score}%` }} /></span><span className="meter-value">{p.score}</span><LevelBadge level={p.level} /></span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Security() {
  useTitle('Security');
  const load = useLoad('/security/overview');
  const [reviewing, setReviewing] = useState(null);
  return (
    <>
      <PageHead title="Security">Unusual behaviour, and proof that the record is whole.</PageHead>
      <Loaded load={load} rows={8}>
        {({ totals, alerts, people, activity, integrity }) => (
          <>
            <IntegrityCheck result={integrity} onChecked={load.reload} />
            <dl className="tiles">
              {[['Open alerts', totals.openAlerts], ['In progress', totals.pending], ['Approved', totals.approved], ['Rejected', totals.rejected]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
            <Card title="Alerts" flush>
              {alerts.length ? <ul>{alerts.map((a) => <AlertRow key={a.id} alert={a} onReview={setReviewing} />)}</ul> : <Empty title="No alerts">Unusual approvals and blocked attempts appear here.</Empty>}
            </Card>
            <div className="split split-even">
              <Card title="Risk by person, last 30 days" flush><PeopleTable people={people} /></Card>
              <Card title="Decisions per day"><ActivityChart days={activity} /></Card>
            </div>
          </>
        )}
      </Loaded>
      {reviewing && <ReviewDialog alert={reviewing} onClose={() => setReviewing(null)} onSaved={() => { setReviewing(null); load.reload(); }} />}
    </>
  );
}
