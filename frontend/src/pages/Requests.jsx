import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { STATUSES } from '../format.js';
import { useDebounced, useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Card, Empty, Loaded, PageHead } from '../ui/index.jsx';
import { RequestTable } from '../ui/RequestTable.jsx';

const SCOPES = { all: 'All', inbox: 'Waiting for me', mine: 'Submitted by me' };

export function Requests() {
  useTitle('Requests');
  const { user } = useSession();
  const admin = user.role === 'admin';
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') ?? 'all';
  const status = scope === 'inbox' ? '' : params.get('status') ?? '';
  const [q, setQ] = useState('');
  const settled = useDebounced(q.trim());
  const load = useLoad(`/requests?${new URLSearchParams({ scope, ...(status && { status }), ...(settled && { q: settled }) })}`);
  const update = (key, value) => setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });

  return (
    <>
      <PageHead title="Requests" action={!admin && <Link className="button button-primary" to="/requests/new"><Plus size={16} aria-hidden="true" />New request</Link>}>
        {admin ? 'Every request on the platform.' : 'Requests you submitted, decided or can decide.'}
      </PageHead>
      <div className="toolbar">
        {!admin && (
          <div className="segments" role="group" aria-label="Which requests">
            {Object.entries(SCOPES).map(([value, label]) => <button key={value} type="button" aria-pressed={scope === value} onClick={() => update('scope', value === 'all' ? '' : value)}>{label}</button>)}
          </div>
        )}
        <label className="search"><Search size={16} aria-hidden="true" /><input type="search" placeholder="Search by title, reference or person" aria-label="Search requests" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {scope !== 'inbox' && (
          <select className="control control-inline" aria-label="Status" value={status} onChange={(e) => update('status', e.target.value)}>
            <option value="">Any status</option>
            {Object.entries(STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
      </div>
      <Card flush>
        <Loaded load={load} rows={6}>
          {({ requests }) => (requests.length ? <RequestTable requests={requests} /> : <Empty title="No requests match">Try another filter or search.</Empty>)}
        </Loaded>
      </Card>
    </>
  );
}
