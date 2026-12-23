import { ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { formatDateTime } from '../format.js';
import { useAction } from '../hooks.js';
import { Button, Notice } from './index.jsx';

/** Recomputes the whole audit chain on the server and says exactly where it breaks, if it does. */
export function IntegrityCheck({ result, onChecked }) {
  const { run, busy, error } = useAction(async () => { await api.post('/audit/verify'); onChecked(); });
  const button = <Button variant="secondary" icon={ShieldCheck} busy={busy} onClick={run}>{busy ? 'Checking' : 'Verify integrity'}</Button>;
  if (error) return <Notice tone="danger" title="The check did not finish" action={button}>{error.message}</Notice>;
  if (!result) return <Notice title="The audit chain has not been checked yet" action={button}>This recomputes every hash, signature and timestamp from the start.</Notice>;
  return result.ok ? (
    <Notice tone="success" title="The audit chain is intact" action={button}>
      {result.events} entries and {result.seals} signed seals checked on {formatDateTime(result.checkedAt)}.
    </Notice>
  ) : (
    <Notice tone="danger" title={`The audit chain is broken at entry ${result.brokenAt}`} action={button}>
      {result.reason}. Checked on {formatDateTime(result.checkedAt)}.
    </Notice>
  );
}
