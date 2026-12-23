import { createContext, use, useCallback, useEffect, useMemo, useState } from 'react';
import { api, whenSignedOut } from './api.js';

const SessionContext = createContext(null);
export const useSession = () => use(SessionContext);

export function SessionProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined: not known yet, null: signed out
  const [config, setConfig] = useState(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setUser(await api.get('/auth/me'));
    } catch (error) {
      if (error.status === 401) setUser(null);
      else setFailed(true);
    }
  }, []);

  useEffect(() => {
    whenSignedOut(() => setUser(null));
    api.get('/config').then(setConfig, () => setFailed(true));
    refresh();
  }, [refresh]);

  const value = useMemo(() => ({
    user, config, refresh,
    signIn: async (email, password) => setUser(await api.post('/auth/login', { email, password })),
    signOut: async () => { await api.post('/auth/logout').catch(() => {}); setUser(null); },
  }), [user, config, refresh]);

  if (failed) {
    return (
      <main className="splash">
        <h1>ApprovalChain is not responding</h1>
        <p>The server may still be starting. Wait a few seconds, then reload the page.</p>
        <button className="button" type="button" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
  if (user === undefined || !config) return <div className="splash" aria-busy="true"><span className="spinner" /></div>;
  return <SessionContext value={value}>{children}</SessionContext>;
}
