import { ChevronDown, Search, Stamp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { actionLabel, formatDateTime, isAlarming } from '../format.js';
import { useAction, useDebounced, useLoad, useTitle } from '../hooks.js';
import { Button, Card, Empty, ErrorNotice, Hash, Loaded, PageHead } from '../ui/index.jsx';
import { IntegrityCheck } from '../ui/IntegrityCheck.jsx';

function Row({ event, seal, broken }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={broken ? 'row-broken' : ''}>
        <td data-label="Entry" className="mono">{event.seq}</td>
        <td data-label="Time" className="nowrap">{formatDateTime(event.ts)}</td>
        <td data-label="Who">{event.actor?.name ?? 'System'}<small>{event.ip}</small></td>
        <td data-label="What"><span className={isAlarming(event.action) ? 'bad-text' : ''}>{actionLabel(event.action)}</span><small>{event.details.ref ?? event.details.name ?? event.details.email}</small></td>
        <td data-label="Hash"><Hash value={event.hash} label="entry hash" short /></td>
        <td className="row-actions">
          {seal && <span className="sealed" title={`Signed and timestamped ${formatDateTime(seal.tsTime)}`}><Stamp size={15} aria-hidden="true" />Sealed</span>}
          <button type="button" className="icon-button" aria-expanded={open} aria-label={`Details of entry ${event.seq}`} onClick={() => setOpen(!open)}><ChevronDown size={17} className={open ? 'flip' : ''} /></button>
        </td>
      </tr>
      {open && <tr className="row-detail"><td colSpan={6}><pre>{JSON.stringify(event, null, 2)}</pre></td></tr>}
    </>
  );
}

export function Audit() {
  useTitle('Audit trail');
  const [q, setQ] = useState('');
  const settled = useDebounced(q.trim());
  const load = useLoad(`/audit?${new URLSearchParams(settled ? { q: settled } : {})}`);
  const overview = useLoad('/security/overview');
  const [older, setOlder] = useState({ events: [], more: null });
  useEffect(() => setOlder({ events: [], more: null }), [load.data]);
  const integrity = overview.data?.integrity;
  const next = useAction(async (before) => {
    const page = await api.get(`/audit?${new URLSearchParams({ before, ...(settled && { q: settled }) })}`);
    setOlder((o) => ({ events: [...o.events, ...page.events], more: page.more }));
  });

  return (
    <>
      <PageHead title="Audit trail">Each entry carries the hash of the one before it. Entries can be added, never edited or removed.</PageHead>
      {overview.data && <IntegrityCheck result={integrity} onChecked={() => { overview.reload(); load.reload(); }} />}
      <div className="toolbar"><label className="search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search the audit trail" placeholder="Search by person, reference, action or IP address" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>
      <Card flush>
        <Loaded load={load} rows={10}>
          {(page) => {
            const events = [...page.events, ...older.events];
            const seals = new Map(page.seals.map((s) => [s.seq, s]));
            if (!events.length) return <Empty title="No entries match">Try another search.</Empty>;
            return (
              <>
                <div className="table-wrap">
                  <table className="table table-stack">
                    <thead><tr><th>Entry</th><th>Time</th><th>Who</th><th>What</th><th>Hash</th><th><span className="sr-only">Details</span></th></tr></thead>
                    <tbody>{events.map((e) => <Row key={e.seq} event={e} seal={seals.get(e.seq)} broken={integrity?.brokenAt === e.seq} />)}</tbody>
                  </table>
                </div>
                <ErrorNotice error={next.error} />
                {(older.more ?? page.more) && <div className="more"><Button variant="secondary" busy={next.busy} onClick={() => next.run(events.at(-1).seq)}>Show older entries</Button></div>}
              </>
            );
          }}
        </Loaded>
      </Card>
    </>
  );
}
