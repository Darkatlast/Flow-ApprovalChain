import { Link } from 'react-router';
import { formatAgo, formatMoney } from '../format.js';
import { ChainDots } from './Chain.jsx';
import { StatusBadge } from './index.jsx';

export function RequestTable({ requests }) {
  return (
    <div className="table-wrap">
      <table className="table table-stack">
        <thead><tr><th>Request</th><th>From</th><th className="num">Amount</th><th>Chain</th><th>Status</th><th>Submitted</th></tr></thead>
        <tbody>
          {requests.map((r) => (
            <tr key={r.id}>
              <td data-label="Request"><Link className="row-link" to={`/requests/${r.id}`}>{r.title}</Link><small>{r.ref}</small></td>
              <td data-label="From">{r.submittedBy.name}<small>{r.department}</small></td>
              <td data-label="Amount" className="num">{r.amount === null ? <span className="muted">None</span> : formatMoney(r.amount, r.currency)}</td>
              <td data-label="Chain"><ChainDots steps={r.steps} status={r.status} /></td>
              <td data-label="Status"><StatusBadge status={r.status} /></td>
              <td data-label="Submitted" className="nowrap">{formatAgo(r.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
