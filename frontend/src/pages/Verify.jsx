import { CircleCheck, CircleX, FileSearch } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatDateTime } from '../format.js';
import { useLoad, useTitle } from '../hooks.js';
import { Chain } from '../ui/Chain.jsx';
import { CheckList } from '../ui/CheckList.jsx';
import { Button, Card, Facts, Hash, Input, Notice, StatusBadge } from '../ui/index.jsx';
import { Logo } from '../ui/Logo.jsx';
import { ThemeSwitch } from '../ui/ThemeSwitch.jsx';

/** Hashes the visitor's own copy in their browser. The file never leaves their computer. */
function CompareFile({ expected }) {
  const [result, setResult] = useState(null);
  async function compare(file) {
    if (!file) return;
    if (!crypto.subtle) { setResult({ problem: 'This browser only allows the comparison over HTTPS.' }); return; }
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    setResult({ name: file.name, same: hash === expected });
  }
  return (
    <Card title="Is your copy the same document?">
      <p className="muted">Compare your file with the one that was decided on. It stays on your computer.</p>
      <label className="button button-secondary"><FileSearch size={16} aria-hidden="true" />Choose a file<input type="file" className="sr-only" onChange={(e) => compare(e.target.files[0])} /></label>
      {result?.problem && <Notice tone="warning">{result.problem}</Notice>}
      {result?.name && (result.same
        ? <Notice tone="success" title="Same document">{result.name} is identical to the document that was decided on.</Notice>
        : <Notice tone="danger" title="Different document">{result.name} is not the document that was decided on. Even a one-character change causes this.</Notice>)}
    </Card>
  );
}

function Lookup() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  return (
    <Card>
      <h1>Verify an approval</h1>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); navigate(`/verify/${encodeURIComponent(value.trim().split('/').pop())}`); }}>
        <p className="muted">Paste the verification link or code from an approval certificate, or scan its QR code. You do not need an account.</p>
        <Input label="Link or code" required value={value} onChange={(e) => setValue(e.target.value)} />
        <div className="actions"><Button type="submit">Verify</Button></div>
      </form>
    </Card>
  );
}

const HEADLINES = {
  approved: 'Genuine approval',
  rejected: 'Genuine record: this request was rejected',
  withdrawn: 'Genuine record: this request was withdrawn',
  pending: 'Genuine so far, but not finished',
};

function Result({ data }) {
  const { verification: v, trust } = data;
  const tone = !v.ok ? 'bad' : data.status === 'approved' ? 'good' : 'neutral';
  const Icon = v.ok ? CircleCheck : CircleX;
  return (
    <>
      <section className={`verdict verdict-${tone}`}>
        <Icon size={40} aria-hidden="true" />
        <div>
          <h1>{v.ok ? HEADLINES[data.status] : 'Do not rely on this approval'}</h1>
          <p>{v.ok ? `All ${v.checks.length} checks passed, recomputed ${formatDateTime(v.checkedAt)}.` : 'The record no longer matches its signatures. It has been changed.'}</p>
        </div>
      </section>
      <div className="split split-even">
        <Card title={data.ref} action={<StatusBadge status={data.status} />}><Chain steps={data.steps} closed={data.status !== 'pending'} /></Card>
        <div className="column">
          <CompareFile expected={data.documentSha256} />
          <Card title="Record"><Facts items={[
            ['Submitted by', data.submittedBy], ['Submitted', formatDateTime(data.submittedAt)], data.closedAt && ['Closed', formatDateTime(data.closedAt)],
            ['Document SHA-256', <Hash key="h" value={data.documentSha256} label="document hash" />],
            v.seal && ['Audit seal', `Covers entry ${v.seal.seq}, timestamped ${formatDateTime(v.seal.time)}`],
          ]} /></Card>
        </div>
      </div>
      <Card title="Checks"><CheckList checks={v.checks} /></Card>
      <Card title="Root certificates">
        <p className="muted">If you have the evidence pack, the fingerprints printed by its verify.sh should match these.</p>
        <Facts items={[['Signing, SHA-256', <code key="s">{trust.signingCa}</code>], ['Timestamps, SHA-256', <code key="t">{trust.timestampCa}</code>]]} />
      </Card>
    </>
  );
}

export function Verify() {
  const { publicId } = useParams();
  useTitle('Verify an approval');
  const load = useLoad(publicId ? `/verify/${encodeURIComponent(publicId)}` : null);
  let body = <Lookup />;
  if (publicId && load.error) body = <><Notice tone="danger" title="Not verified">{load.error.message}</Notice><Lookup /></>;
  else if (publicId) body = load.data ? <Result data={load.data} /> : <div className="viewer-message" aria-busy="true"><span className="spinner" /></div>;
  return (
    <div className="public">
      <header><Link to="/"><Logo /></Link><span>Public verification</span><ThemeSwitch /></header>
      <main>{body}</main>
    </div>
  );
}
