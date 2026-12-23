import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.js';
import { APPROVER_ROLES, CATEGORIES, ROLES, formatMoney } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Seal } from '../ui/Chain.jsx';
import { Badge, Button, Card, Dialog, Empty, ErrorNotice, Input, Loaded, PageHead } from '../ui/index.jsx';

const BLANK = {
  name: '', description: '', priority: 10, active: true,
  conditions: { categories: [], departments: [], minAmount: null, maxAmount: null },
  steps: [{ role: 'manager', label: 'Line manager', sameDepartment: true }],
};

function describe({ categories, departments, minAmount, maxAmount }, currency) {
  const parts = [categories.length ? categories.map((c) => CATEGORIES[c]).join(' or ') : 'Any category'];
  if (departments.length) parts.push(`from ${departments.join(' or ')}`);
  if (minAmount !== null) parts.push(`${formatMoney(minAmount, currency)} or more`);
  if (maxAmount !== null) parts.push(`below ${formatMoney(maxAmount, currency)}`);
  return parts.join(', ');
}

function StepEditor({ steps, onChange }) {
  const edit = (i, changes) => onChange(steps.map((s, j) => (i === j ? { ...s, ...changes } : s)));
  const move = (i, by) => { const next = [...steps]; [next[i], next[i + by]] = [next[i + by], next[i]]; onChange(next); };
  return (
    <fieldset className="step-editor">
      <legend>Approval steps, in order</legend>
      {steps.map((s, i) => (
        <div className="step-row" key={i}>
          <Seal status="waiting" index={i} />
          <input className="control" aria-label={`Name of step ${i + 1}`} required maxLength={60} value={s.label} onChange={(e) => edit(i, { label: e.target.value })} />
          <select className="control" aria-label={`Role for step ${i + 1}`} value={s.role} onChange={(e) => edit(i, { role: e.target.value })}>{APPROVER_ROLES.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select>
          <label className="check"><input type="checkbox" checked={s.sameDepartment} onChange={(e) => edit(i, { sameDepartment: e.target.checked })} />Same department</label>
          <span className="step-tools">
            <button type="button" className="icon-button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`}><ArrowUp size={16} /></button>
            <button type="button" className="icon-button" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label={`Move step ${i + 1} down`}><ArrowDown size={16} /></button>
            <button type="button" className="icon-button" disabled={steps.length === 1} onClick={() => onChange(steps.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}><Trash2 size={16} /></button>
          </span>
        </div>
      ))}
      {steps.length < 6 && <Button variant="quiet" icon={Plus} onClick={() => onChange([...steps, { role: 'director', label: 'Director sign-off', sameDepartment: false }])}>Add a step</Button>}
    </fieldset>
  );
}

function PolicyDialog({ policy, onClose, onSaved }) {
  const { config } = useSession();
  const [form, setForm] = useState(() => ({ ...BLANK, ...policy }));
  const [departments, setDepartments] = useState(form.conditions.departments.join(', '));
  const [deleting, setDeleting] = useState(false);
  const condition = (changes) => setForm({ ...form, conditions: { ...form.conditions, ...changes } });
  const limit = (key) => ({ type: 'number', min: 0, step: '0.01', value: form.conditions[key] ?? '', onChange: (e) => condition({ [key]: e.target.value === '' ? null : Number(e.target.value) }) });
  const toggle = (c) => condition({ categories: form.conditions.categories.includes(c) ? form.conditions.categories.filter((x) => x !== c) : [...form.conditions.categories, c] });
  const save = useAction(async () => {
    const { name, description, priority, active, steps } = form;
    const body = { name, description, priority: Number(priority), active, steps, conditions: { ...form.conditions, departments: departments.split(',').map((d) => d.trim()).filter(Boolean) } };
    await (policy ? api.put(`/policies/${policy.id}`, body) : api.post('/policies', body));
    onSaved();
  });
  const remove = useAction(async () => { await api.delete(`/policies/${policy.id}`); onSaved(); });

  return (
    <Dialog title={policy ? 'Edit policy' : 'New policy'} onClose={onClose} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
        <p className="muted">Changes apply to new requests. Requests already in progress keep the chain they started with.</p>
        <Input label="Name" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <fieldset><legend>Applies to</legend><div className="choices">{Object.entries(CATEGORIES).map(([value, label]) => <label className="check" key={value}><input type="checkbox" checked={form.conditions.categories.includes(value)} onChange={() => toggle(value)} />{label}</label>)}</div><p className="hint">Leave all unticked for any category</p></fieldset>
        <div className="pair">
          <Input label={`From (${config.currency})`} optional hint="This amount and above" {...limit('minAmount')} />
          <Input label={`Up to (${config.currency})`} optional hint="Below this amount" {...limit('maxAmount')} />
        </div>
        <div className="pair">
          <Input label="Departments" optional hint="Separate with commas. Empty means all" value={departments} onChange={(e) => setDepartments(e.target.value)} />
          <Input label="Priority" type="number" min="0" max="1000" required hint="If several match, the highest wins" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
        </div>
        <StepEditor steps={form.steps} onChange={(steps) => setForm({ ...form, steps })} />
        <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Active</label>
        <ErrorNotice error={save.error ?? remove.error} />
        <div className="actions">
          <Button type="submit" busy={save.busy}>Save policy</Button>
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          {policy && (deleting
            ? <Button variant="danger" className="push" busy={remove.busy} onClick={remove.run}>Yes, delete it</Button>
            : <Button variant="quiet" className="push" onClick={() => setDeleting(true)}>Delete policy</Button>)}
        </div>
      </form>
    </Dialog>
  );
}

export function Policies() {
  useTitle('Policies');
  const { user, config } = useSession();
  const admin = user.role === 'admin';
  const load = useLoad('/policies');
  const [editing, setEditing] = useState(null);
  return (
    <>
      <PageHead title="Policies" action={admin && <Button icon={Plus} onClick={() => setEditing('new')}>New policy</Button>}>
        The first match from the top decides who approves. Nobody can approve their own request or act on two steps of one request.
      </PageHead>
      <Loaded load={load}>
        {({ policies }) => (policies.length ? policies.map((p) => (
          <Card key={p.id} className={p.active ? '' : 'policy-off'}>
            <div className="policy-main">
              <div><h2>{p.name}</h2><p>{describe(p.conditions, config.currency)}</p></div>
              <div className="policy-side">{!p.active && <Badge>Off</Badge>}<small>Priority {p.priority}, version {p.version}</small>{admin && <Button variant="secondary" onClick={() => setEditing(p)}>Edit</Button>}</div>
            </div>
            <ol className="route">{p.steps.map((s, i) => <li key={i}><strong>{s.label}</strong><small>{ROLES[s.role]}{s.sameDepartment && ', same department'}</small></li>)}</ol>
          </Card>
        )) : <Card><Empty title="No policies yet">Until there is one, nobody can submit a request.</Empty></Card>)}
      </Loaded>
      {editing && <PolicyDialog policy={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load.reload(); }} />}
    </>
  );
}
