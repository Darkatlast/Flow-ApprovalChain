import { Fingerprint, Link2, Stamp } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ROLES } from '../format.js';
import { useAction, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Button, ErrorNotice, Input, Notice } from '../ui/index.jsx';
import { Logo } from '../ui/Logo.jsx';
import { ThemeSwitch } from '../ui/ThemeSwitch.jsx';

const POINTS = [
  [Fingerprint, 'Every approver proves who they are', 'A passkey or authenticator code for each decision, not only when signing in.'],
  [Stamp, 'Every decision is signed and timestamped', 'Bound to the exact document, down to the last byte.'],
  [Link2, 'Every action joins an unbroken chain', 'Change one record and the chain shows where.'],
];

export function Login() {
  useTitle('Sign in');
  const { signIn, config } = useSession();
  const { search } = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const demo = useLoad(config.demoMode ? '/demo/accounts' : null);
  const { run, busy, error } = useAction(signIn);
  const ssoFailed = new URLSearchParams(search).get('error') === 'sso' && !error;

  return (
    <div className="login">
      <aside className="login-story" aria-label="About ApprovalChain">
        <Logo size={30} />
        <div>
          <h1>Approvals that stand up to scrutiny</h1>
          <ul>
            {POINTS.map(([Icon, title, text]) => <li key={title}><Icon size={22} aria-hidden="true" /><div><strong>{title}</strong><p>{text}</p></div></li>)}
          </ul>
        </div>
        <div className="login-foot"><p>Holding a certificate? <Link to="/verify">Verify an approval</Link></p><ThemeSwitch /></div>
      </aside>
      <main className="login-panel">
        <form onSubmit={(e) => { e.preventDefault(); run(email, password); }}>
          <h2>Sign in</h2>
          {ssoFailed && <Notice tone="danger" title="Single sign-on did not work">Your identity provider account does not match an active account here. Ask an administrator.</Notice>}
          <ErrorNotice error={error} />
          <Input label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button type="submit" busy={busy}>Sign in</Button>
          {config.sso && <a className="button button-secondary" href="/api/auth/oidc/start">Continue with {config.sso.label}</a>}
        </form>
        {demo.data && (
          <section className="demo-box" aria-labelledby="demo-title">
            <h3 id="demo-title">Demo accounts</h3>
            <p>Choose a person to sign in as them. Everyone uses the password <code>{demo.data.password}</code>.</p>
            <ul>
              {demo.data.people.map((p) => (
                <li key={p.email}>
                  <button type="button" disabled={busy} onClick={() => run(p.email, demo.data.password)}>
                    <strong>{p.name}</strong><span>{ROLES[p.role]}</span><small>{p.email}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
