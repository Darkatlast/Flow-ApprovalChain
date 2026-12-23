import { useEffect } from 'react';
import { ROLES } from '../format.js';
import { useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { CopyButton, Empty, Loaded, Notice } from '../ui/index.jsx';
import { Logo } from '../ui/Logo.jsx';
import { ThemeSwitch } from '../ui/ThemeSwitch.jsx';

export function DemoAuthenticator() {
  useTitle('Demo authenticator');
  const { config } = useSession();
  const load = useLoad(config.demoMode ? '/demo/authenticator' : null);
  const { reload } = load;
  useEffect(() => {
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!config.demoMode) return <main className="splash"><Empty title="This page only exists in demo mode" /></main>;
  return (
    <div className="public public-narrow">
      <header><Logo /><span>Demo mode</span><ThemeSwitch /></header>
      <main>
        <h1>Demo authenticator</h1>
        <Notice title="This page stands in for each person’s phone">It exists only in demo mode. In real use, codes live in an app on the approver’s own device.</Notice>
        <Loaded load={load}>
          {({ people, secondsLeft }) => (
            <>
              <ul className="phones">
                {people.map((p) => (
                  <li key={p.email}>
                    <div><strong>{p.name}</strong><small>{ROLES[p.role]}, {p.email}</small></div>
                    {p.code ? <span className="phone-code"><code>{p.code.slice(0, 3)} {p.code.slice(3)}</code><CopyButton value={p.code} label={`code for ${p.name}`} /></span> : <small>Used. Next code in {secondsLeft} s</small>}
                  </li>
                ))}
              </ul>
              <p className="muted">Each code works once. New codes in {secondsLeft} seconds.</p>
            </>
          )}
        </Loaded>
      </main>
    </div>
  );
}
