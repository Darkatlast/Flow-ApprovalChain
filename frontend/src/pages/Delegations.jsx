import { Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.js';
import { ROLES, formatDate } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Badge, Button, Card, Dialog, Empty, ErrorNotice, Input, Loaded, PageHead, Select } from '../ui/index.jsx';

const TONES = { active: 'good', scheduled: 'progress', ended: 'neutral', revoked: 'neutral' };
const LABELS = { active: 'Active', scheduled: 'Scheduled', ended: 'Ended', revoked: 'Ended early' };
const isoDay = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString('en-CA'); };

function NewDelegation({ people, onClose, onSaved }) {
  const [form, setForm] = useState({ toId: people[0]?.id ?? '', from: isoDay(0), until: isoDay(7), reason: '' });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const { run, busy, error } = useAction(async () => {
    const startsAt = form.from === isoDay(0) ? new Date() : new Date(`${form.from}T00:00:00`);
    await api.post('/delegations', { toId: form.toId, startsAt, endsAt: new Date(`${form.until}T23:59:59`), reason: form.reason });
    onSaved();
  });
  return (
    <Dialog title="Delegate your approvals" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <p className="muted">They sign as themselves, on your behalf, and the record shows both names. They still cannot decide a request that either of you submitted or already decided.</p>
        <Select label="To" value={form.toId} onChange={set('toId')} options={Object.fromEntries(people.map((p) => [p.id, `${p.name}, ${ROLES[p.role]}`]))} />
        <div className="pair">
          <Input label="From" type="date" required min={isoDay(0)} value={form.from} onChange={set('from')} />
          <Input label="Until" type="date" required min={form.from} max={isoDay(89)} value={form.until} onChange={set('until')} hint="Includes this day" />
        </div>
        <Input label="Reason" required maxLength={200} placeholder="Annual leave" value={form.reason} onChange={set('reason')} />
        <ErrorNotice error={error} />
        <div className="actions"><Button type="submit" busy={busy} disabled={!people.length}>Delegate</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
      </form>
    </Dialog>
  );
}

export function Delegations() {
  useTitle('Delegations');
  const { user } = useSession();
  const admin = user.role === 'admin';
  const load = useLoad('/delegations');
  const candidates = useLoad(admin || user.role === 'employee' ? null : '/delegations/candidates');
  const [adding, setAdding] = useState(false);
  const end = useAction(async (id) => { await api.delete(`/delegations/${id}`); load.reload(); });

  return (
    <>
      <PageHead title="Delegations" action={candidates.data && <Button icon={Plus} onClick={() => setAdding(true)}>Delegate</Button>}>
        {admin ? 'Who is standing in for whom.' : 'Let a colleague decide for you while you are away.'}
      </PageHead>
      <ErrorNotice error={end.error} />
      <Card flush>
        <Loaded load={load}>
          {({ delegations }) => (delegations.length ? (
            <div className="table-wrap">
              <table className="table table-stack">
                <thead><tr><th>From</th><th>To</th><th>Dates</th><th>Reason</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {delegations.map((d) => (
                    <tr key={d.id}>
                      <td data-label="From">{d.from.name}<small>{ROLES[d.from.role]}</small></td>
                      <td data-label="To">{d.to.name}<small>{ROLES[d.to.role]}</small></td>
                      <td data-label="Dates">{formatDate(d.startsAt)} to {formatDate(d.endsAt)}</td>
                      <td data-label="Reason">{d.reason}</td>
                      <td data-label="Status"><Badge tone={TONES[d.status]}>{LABELS[d.status]}</Badge></td>
                      <td className="row-actions">{['active', 'scheduled'].includes(d.status) && (admin || d.from.id === user.id) && <Button variant="secondary" busy={end.busy} onClick={() => end.run(d.id)}>End now</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty title="No delegations">{admin ? 'Approvers set these up themselves.' : 'Going away? Choose someone to decide for you.'}</Empty>)}
        </Loaded>
      </Card>
      {adding && <NewDelegation people={candidates.data.people} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load.reload(); }} />}
    </>
  );
}
