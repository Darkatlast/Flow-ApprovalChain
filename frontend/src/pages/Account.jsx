import { startRegistration } from '@simplewebauthn/browser';
import { Fingerprint, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useState } from 'react';
import { api } from '../api.js';
import { ROLES, formatDate } from '../format.js';
import { useAction, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Badge, Button, Card, CopyButton, Dialog, ErrorNotice, Facts, Input, Notice, PageHead } from '../ui/index.jsx';
import { Logo } from '../ui/Logo.jsx';

function PasswordForm({ onDone }) {
  const [form, setForm] = useState({ current: '', next: '' });
  const { run, busy, error } = useAction(async () => {
    await api.post('/account/password', form);
    setForm({ current: '', next: '' });
    await onDone();
  });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(); }}>
      <Input label="Current password" type="password" autoComplete="current-password" required value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
      <Input label="New password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
      <ErrorNotice error={error} />
      <div className="actions"><Button type="submit" busy={busy}>Change password</Button></div>
    </form>
  );
}

export function ForcedPassword() {
  useTitle('Choose a password');
  const { refresh, signOut } = useSession();
  return (
    <main className="splash">
      <div className="splash-card">
        <Logo />
        <h1>Choose your own password</h1>
        <p>You signed in with a temporary password. Replace it so that only you know it.</p>
        <PasswordForm onDone={refresh} />
        <Button variant="quiet" onClick={signOut}>Sign out</Button>
      </div>
    </main>
  );
}

function AuthenticatorSetup({ onClose, onDone }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState(null);
  const begin = useAction(async () => {
    const { secret, uri } = await api.post('/account/totp/setup', { password });
    setSetup({ secret, qr: await QRCode.toDataURL(uri, { width: 200, margin: 1 }) });
  });
  const confirm = useAction(async () => { await api.post('/account/totp/confirm', { code }); await onDone(); });
  if (!setup) {
    return (
      <Dialog title="Set up an authenticator app" onClose={onClose}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); begin.run(); }}>
          <Input label="Your password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} hint="Asked again because this changes how you prove who you are" />
          <ErrorNotice error={begin.error} />
          <div className="actions"><Button type="submit" busy={begin.busy}>Continue</Button></div>
        </form>
      </Dialog>
    );
  }
  return (
    <Dialog title="Scan this with your app" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); confirm.run(); }}>
        <img className="qr" src={setup.qr} width="200" height="200" alt="QR code for your authenticator app" />
        <p className="muted">No camera? Enter this key instead:</p>
        <span className="hash"><code>{setup.secret.match(/.{4}/g).join(' ')}</code><CopyButton value={setup.secret} label="setup key" /></span>
        <Input label="Code shown in the app" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <ErrorNotice error={confirm.error} />
        <div className="actions"><Button type="submit" busy={confirm.busy}>Finish</Button></div>
      </form>
    </Dialog>
  );
}

function PasskeySetup({ onClose, onDone }) {
  const [form, setForm] = useState({ name: '', password: '' });
  const { run, busy, error } = useAction(async () => {
    const optionsJSON = await api.post('/account/passkeys/options', { password: form.password });
    let response;
    try {
      response = await startRegistration({ optionsJSON });
    } catch (e) {
      throw new Error(e.name === 'InvalidStateError' ? 'This device already has a passkey for your account.' : 'The passkey was not created. Try again, or use an authenticator app.');
    }
    await api.post('/account/passkeys', { response, name: form.name });
    await onDone();
  });
  return (
    <Dialog title="Add a passkey" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <Input label="Name" placeholder="Work laptop" required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input label="Your password" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <ErrorNotice error={error} />
        <div className="actions"><Button type="submit" busy={busy}>Continue</Button></div>
      </form>
    </Dialog>
  );
}

export function Account() {
  useTitle('My account');
  const { user, refresh } = useSession();
  const [open, setOpen] = useState(null);
  const [changed, setChanged] = useState(false);
  const remove = useAction(async (id) => { await api.delete(`/account/passkeys/${encodeURIComponent(id)}`); await refresh(); });
  const done = async () => { await refresh(); setOpen(null); };
  const { totp, passkeys } = user.mfa;

  return (
    <>
      <PageHead title="My account">{user.email}</PageHead>
      <div className="split split-even">
        <Card title="Identity checks">
          <p className="muted">{user.role === 'admin' ? 'Administrators never approve requests, so these are optional for you.' : 'Asked for every time you approve or reject something.'}</p>
          <ul className="methods">
            <li>
              <Smartphone size={20} aria-hidden="true" />
              <div><strong>Authenticator app</strong><small>A new six-digit code every 30 seconds</small></div>
              {totp && <Badge tone="good">On</Badge>}
              <Button variant="secondary" onClick={() => setOpen('totp')}>{totp ? 'Replace' : 'Set up'}</Button>
            </li>
            {passkeys.map((p) => (
              <li key={p.id}>
                <Fingerprint size={20} aria-hidden="true" />
                <div><strong>{p.name}</strong><small>Passkey added {formatDate(p.createdAt)}</small></div>
                <Button variant="secondary" busy={remove.busy} onClick={() => remove.run(p.id)}>Remove</Button>
              </li>
            ))}
            <li>
              <Fingerprint size={20} aria-hidden="true" />
              <div><strong>Passkey or security key</strong><small>Fingerprint, face, PIN or a hardware key</small></div>
              <Button variant="secondary" onClick={() => setOpen('passkey')}>Add</Button>
            </li>
          </ul>
          <ErrorNotice error={remove.error} />
        </Card>
        <div className="column">
          <Card title="Profile"><Facts items={[['Name', user.name], ['Role', ROLES[user.role]], ['Title', user.title], ['Department', user.department]]} /></Card>
          <Card title="Password">
            {changed && <Notice tone="success" title="Password changed">Your other sessions were signed out.</Notice>}
            <PasswordForm onDone={() => setChanged(true)} />
          </Card>
        </div>
      </div>
      {open === 'totp' && <AuthenticatorSetup onClose={() => setOpen(null)} onDone={done} />}
      {open === 'passkey' && <PasskeySetup onClose={() => setOpen(null)} onDone={done} />}
    </>
  );
}
