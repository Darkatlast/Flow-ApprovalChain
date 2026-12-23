import { Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.js';
import { ROLES } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Badge, Button, Card, CopyButton, Dialog, ErrorNotice, Input, Loaded, PageHead, Select } from '../ui/index.jsx';

function TemporaryPassword({ name, password, onClose }) {
  return (
    <Dialog title="Temporary password" onClose={onClose}>
      <div className="stack">
        <p>Give this to {name} in person or by phone. It is shown once, and they must replace it when they sign in.</p>
        <span className="hash hash-large"><code>{password}</code><CopyButton value={password} label="password" /></span>
        <div className="actions"><Button onClick={onClose}>Done</Button></div>
      </div>
    </Dialog>
  );
}

function AccountActions({ person, self, onSaved, onPassword }) {
  const [confirming, setConfirming] = useState(null);
  const { run, busy, error } = useAction(async (what) => {
    let created;
    if (what === 'password') created = await api.post(`/users/${person.id}/reset-password`);
    if (what === 'mfa') await api.post(`/users/${person.id}/reset-mfa`);
    if (what === 'active') await api.patch(`/users/${person.id}`, { active: !person.active });
    onSaved();
    if (created) onPassword({ name: person.name, password: created.temporaryPassword });
  });
  const actions = [
    ['password', 'Reset password', 'They are signed out and get a temporary password.'],
    ['mfa', 'Reset identity checks', 'Their authenticator app and passkeys stop working. Use this when a phone is lost.'],
    ...(self ? [] : [['active', person.active ? 'Deactivate' : 'Reactivate', person.active ? 'They are signed out and can no longer decide anything.' : 'They can sign in again.']]),
  ];
  return (
    <div className="danger-zone">
      {actions.map(([key, label, text]) => (
        <div key={key}>
          <div><strong>{label}</strong><small>{text}</small></div>
          {confirming === key ? <Button variant="danger" busy={busy} onClick={() => run(key)}>Confirm</Button> : <Button variant="secondary" onClick={() => setConfirming(key)}>{label}</Button>}
        </div>
      ))}
      <p className="hint">Resets are recorded, and approvals in the 24 hours after one are flagged.</p>
      <ErrorNotice error={error} />
    </div>
  );
}

function PersonDialog({ person, self, onClose, onSaved, onPassword }) {
  const [form, setForm] = useState(person ?? { name: '', email: '', role: 'employee', department: '', title: '' });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const save = useAction(async () => {
    const { name, email, role, department, title } = form;
    const created = await (person ? api.patch(`/users/${person.id}`, { name, role, department, title }) : api.post('/users', { name, email, role, department, title }));
    onSaved();
    if (!person) onPassword({ name, password: created.temporaryPassword });
  });
  return (
    <Dialog title={person ? person.name : 'New person'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
        <Input label="Name" required maxLength={80} value={form.name} onChange={set('name')} />
        <Input label="Email" type="email" required disabled={Boolean(person)} value={form.email} onChange={set('email')} />
        <div className="pair"><Select label="Role" options={ROLES} value={form.role} onChange={set('role')} disabled={self} /><Input label="Department" required maxLength={60} value={form.department} onChange={set('department')} /></div>
        <Input label="Job title" required maxLength={80} value={form.title} onChange={set('title')} />
        <ErrorNotice error={save.error} />
        <div className="actions"><Button type="submit" busy={save.busy}>{person ? 'Save changes' : 'Create account'}</Button><Button variant="quiet" onClick={onClose}>Cancel</Button></div>
      </form>
      {person && <AccountActions person={person} self={self} onSaved={onSaved} onPassword={onPassword} />}
    </Dialog>
  );
}

const identityChecks = ({ totp, passkeys }) =>
  [totp && 'App', passkeys.length && `${passkeys.length} passkey${passkeys.length > 1 ? 's' : ''}`].filter(Boolean).join(', ');

export function Users() {
  useTitle('People');
  const { user } = useSession();
  const load = useLoad('/users');
  const [editing, setEditing] = useState(null);
  const [password, setPassword] = useState(null);
  return (
    <>
      <PageHead title="People" action={<Button icon={Plus} onClick={() => setEditing('new')}>New person</Button>}>Everyone gets their own signing certificate when their account is created.</PageHead>
      <Card flush>
        <Loaded load={load} rows={6}>
          {({ users }) => (
            <div className="table-wrap">
              <table className="table table-stack">
                <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Identity checks</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {users.map((p) => (
                    <tr key={p.id}>
                      <td data-label="Name">{p.name}<small>{p.email}</small></td>
                      <td data-label="Role">{ROLES[p.role]}<small>{p.title}</small></td>
                      <td data-label="Department">{p.department}</td>
                      <td data-label="Identity checks">{identityChecks(p.mfa) || <span className="muted">None</span>}</td>
                      <td data-label="Status">{p.active ? <Badge tone="good">Active</Badge> : <Badge>Deactivated</Badge>}</td>
                      <td className="row-actions"><Button variant="secondary" onClick={() => setEditing(p)}>Manage</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Card>
      {editing && <PersonDialog person={editing === 'new' ? null : editing} self={editing.id === user.id} onClose={() => setEditing(null)} onPassword={setPassword} onSaved={() => { setEditing(null); load.reload(); }} />}
      {password && <TemporaryPassword {...password} onClose={() => setPassword(null)} />}
    </>
  );
}
