import { startAuthentication } from '@simplewebauthn/browser';
import { Ban, CircleCheck, Fingerprint, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { formatMoney } from '../format.js';
import { useSession } from '../session.jsx';
import { Button, Dialog, ErrorNotice, Facts, Field, Hash, Notice, Textarea } from './index.jsx';

const SEPARATION = ['self_approval', 'already_decided', 'delegate_of_submitter', 'principal_already_decided', 'admin_cannot_approve'];

/** Confirm identity for this one decision, then sign it. The server repeats every check. */
export function DecisionDialog({ request, decision, onClose }) {
  const { user, config } = useSession();
  const { totp, passkeys } = user.mfa;
  const [method, setMethod] = useState(passkeys.length ? 'passkey' : 'totp');
  const [code, setCode] = useState('');
  const [comment, setComment] = useState('');
  const [stage, setStage] = useState('form'); // form, identity, signing, done
  const [error, setError] = useState(null);
  const approving = decision === 'approve';
  const path = `/requests/${request.id}`;

  async function confirmIdentity() {
    if (method === 'totp') return api.post(`${path}/stepup/totp`, { decision, code });
    const optionsJSON = await api.post(`${path}/stepup/passkey/options`, { decision });
    let response;
    try {
      response = await startAuthentication({ optionsJSON });
    } catch {
      throw new Error('The passkey check was cancelled or timed out. Nothing was signed.');
    }
    return api.post(`${path}/stepup/passkey`, { decision, response });
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setStage('identity');
    try {
      const { token } = await confirmIdentity();
      setStage('signing');
      await api.post(`${path}/decision`, { token, decision, comment });
      setStage('done');
    } catch (problem) {
      setError(problem);
      setCode('');
      setStage('form');
    }
  }

  const title = approving ? 'Approve this request' : 'Reject this request';
  if (stage === 'done') {
    return (
      <Dialog title={title} onClose={onClose}>
        <div className="outcome"><CircleCheck size={44} className="good-text" aria-hidden="true" /><div role="status"><h3>{approving ? 'Approved and signed' : 'Rejected and signed'}</h3></div><p>Your signature is timestamped and recorded in the audit chain.</p><Button onClick={onClose}>Done</Button></div>
      </Dialog>
    );
  }
  if (SEPARATION.includes(error?.code)) {
    return (
      <Dialog title="Blocked by separation of duties" onClose={onClose}>
        <div className="outcome"><Ban size={44} className="bad-text" aria-hidden="true" /><p role="alert">{error.message}</p><p className="muted">This attempt was recorded and is visible to administrators.</p><Button onClick={onClose}>Close</Button></div>
      </Dialog>
    );
  }

  const busy = stage !== 'form';
  const enrolled = totp || passkeys.length > 0;
  return (
    <Dialog title={title} onClose={onClose} locked={busy}>
      <form className="stack" onSubmit={submit}>
        <Facts items={[
          ['Request', `${request.title} (${request.ref})`],
          request.amount !== null && ['Amount', formatMoney(request.amount, request.currency)],
          request.permission.onBehalfOf && ['On behalf of', request.permission.onBehalfOf],
          ['Document', <Hash key="h" value={request.document.sha256} label="document hash" short />],
        ]} />
        <Textarea label={approving ? 'Comment' : 'Why are you rejecting this?'} optional={approving} required={!approving} rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} disabled={busy} />
        {!enrolled ? (
          <Notice tone="warning" title="You have no identity check yet" action={<Link className="button button-secondary" to="/account">Set up</Link>}>Add a passkey or authenticator app to your account first.</Notice>
        ) : (
          <fieldset className="identity" disabled={busy}>
            <legend>Confirm it is you</legend>
            {totp && passkeys.length > 0 && (
              <div className="segments" role="group" aria-label="Method">
                <button type="button" aria-pressed={method === 'passkey'} onClick={() => setMethod('passkey')}><Fingerprint size={16} aria-hidden="true" />Passkey</button>
                <button type="button" aria-pressed={method === 'totp'} onClick={() => setMethod('totp')}><Smartphone size={16} aria-hidden="true" />Code</button>
              </div>
            )}
            {method === 'totp' ? (
              <Field label="Six-digit code from your authenticator app" hint={config.demoMode && <>Demo: get the code from the <a href="/demo/authenticator" target="_blank" rel="noreferrer">demo authenticator</a>.</>}>
                {(ids) => <input {...ids} className="control code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />}
              </Field>
            ) : <p className="muted">Your browser will ask for your fingerprint, face, PIN or security key.</p>}
          </fieldset>
        )}
        <ErrorNotice error={error} />
        <div className="actions">
          <Button type="submit" variant={approving ? 'primary' : 'danger'} busy={busy} disabled={!enrolled}>
            {stage === 'identity' ? 'Checking identity' : stage === 'signing' ? 'Signing' : approving ? 'Approve and sign' : 'Reject and sign'}
          </Button>
          <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
