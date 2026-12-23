import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { APPROVER_ROLES } from '../format.js';
import { useLoad, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Card, Empty, Loaded, Notice, PageHead } from '../ui/index.jsx';
import { RequestTable } from '../ui/RequestTable.jsx';

export function Overview() {
  useTitle('Overview');
  const { user } = useSession();
  const approver = APPROVER_ROLES.includes(user.role);
  const inbox = useLoad(approver ? '/requests?scope=inbox' : null);
  const mine = useLoad('/requests?scope=mine');
  const enrolled = user.mfa.totp || user.mfa.passkeys.length > 0;
  const newRequest = (variant) => <Link className={`button button-${variant}`} to="/requests/new"><Plus size={16} aria-hidden="true" />New request</Link>;

  return (
    <>
      <PageHead title={`Hello, ${user.name.split(' ')[0]}`} action={newRequest('primary')}>{user.title}, {user.department}</PageHead>
      {approver && !enrolled && (
        <Notice tone="warning" title="Set up an identity check before you approve anything" action={<Link className="button button-secondary" to="/account">Set up</Link>}>
          Each decision needs a passkey or a code from an authenticator app.
        </Notice>
      )}
      {approver && (
        <Card title="Waiting for your decision" flush>
          <Loaded load={inbox}>
            {({ requests }) => (requests.length ? <RequestTable requests={requests} /> : <Empty title="Nothing is waiting for you">New requests appear here when they reach your step.</Empty>)}
          </Loaded>
        </Card>
      )}
      <Card title="Your requests" flush action={mine.data?.requests.length > 5 && <Link to="/requests?scope=mine">See all</Link>}>
        <Loaded load={mine}>
          {({ requests }) => (requests.length
            ? <RequestTable requests={requests.slice(0, 5)} />
            : <Empty title="You have not submitted anything yet" action={newRequest('secondary')}>Attach a document and it goes to the right approvers automatically.</Empty>)}
        </Loaded>
      </Card>
    </>
  );
}
