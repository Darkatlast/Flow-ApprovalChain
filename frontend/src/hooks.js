import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

/** Load a path, keep the last good data while reloading, and ignore answers that arrive too late. */
export function useLoad(path) {
  const [state, setState] = useState({ data: null, error: null, path: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const turn = ++latest.current;
    try {
      const data = await api.get(path);
      if (turn === latest.current) setState({ data, error: null, path });
    } catch (error) {
      if (turn === latest.current) setState((s) => ({ data: s.path === path ? s.data : null, error, path }));
    }
  }, [path]);
  useEffect(() => { reload(); }, [reload]);
  return { data: state.data, error: state.error, reload };
}

/** Run an action once at a time and hold its error for display. */
export function useAction(action) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (...args) => {
    if (busy) return undefined;
    setBusy(true);
    setError(null);
    try {
      return await action(...args);
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error };
}

export function useTitle(title) {
  useEffect(() => { document.title = `${title} | ApprovalChain`; }, [title]);
}

export function useDebounced(value, delay = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
