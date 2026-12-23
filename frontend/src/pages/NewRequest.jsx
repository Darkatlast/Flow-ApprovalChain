import { FileText, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api.js';
import { CATEGORIES, ROLES, formatBytes } from '../format.js';
import { useAction, useDebounced, useTitle } from '../hooks.js';
import { useSession } from '../session.jsx';
import { Seal } from '../ui/Chain.jsx';
import { Button, Card, ErrorNotice, Input, Notice, PageHead, Select, Textarea } from '../ui/index.jsx';

const NEEDS_AMOUNT = ['purchase', 'expense'];
const MAX_BYTES = 10 * 1024 * 1024;

function DocumentPicker({ file, onPick }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const drop = (e) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files[0]) onPick(e.dataTransfer.files[0]);
  };
  return (
    <div className="field">
      <span className="label" id="document-label">Document</span>
      <button
        type="button" className={`drop ${over ? 'drop-over' : ''}`} aria-describedby="document-label"
        onClick={() => input.current.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
      >
        {file
          ? <><FileText size={22} aria-hidden="true" /><span><strong>{file.name}</strong><small>{formatBytes(file.size)}. Choose another</small></span></>
          : <><Upload size={22} aria-hidden="true" /><span><strong>Choose a file or drop it here</strong><small>PDF, PNG, JPEG or plain text, up to 10 MB</small></span></>}
      </button>
      <input ref={input} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={(e) => e.target.files[0] && onPick(e.target.files[0])} />
    </div>
  );
}

function ChainPreview({ category, amount }) {
  const settled = useDebounced(amount);
  const [plan, setPlan] = useState(null);
  const ready = settled !== '' || !NEEDS_AMOUNT.includes(category);
  useEffect(() => {
    let current = true;
    const show = (next) => { if (current) setPlan(next); };
    if (ready) api.post('/policies/preview', { category, amount: settled }).then(show, () => show(null));
    else show(null);
    return () => { current = false; };
  }, [category, settled, ready]);

  if (!plan) return <p className="muted">Enter an amount to see who will need to approve this.</p>;
  if (!plan.policy) return <Notice tone="warning" title="No policy covers this">Ask an administrator to add one before you submit.</Notice>;
  return (
    <>
      <p className="muted">Policy: {plan.policy.name}</p>
      <ol className="chain">
        {plan.steps.map((s, i) => (
          <li key={i} className="link">
            <Seal status="waiting" index={i} />
            <div className="link-body">
              <div className="link-head"><strong>{s.label}</strong><span>{ROLES[s.role]}</span></div>
              <p>{s.staffed ? s.candidates.join(' or ') : <span className="bad-text">Nobody is available for this step</span>}</p>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

export function NewRequest() {
  useTitle('New request');
  const navigate = useNavigate();
  const { config } = useSession();
  const [form, setForm] = useState({ title: '', category: 'purchase', amount: '', description: '' });
  const [file, setFile] = useState(null);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const { run, busy, error } = useAction(async () => {
    if (!file) throw new Error('Attach the document that needs approval.');
    if (file.size > MAX_BYTES) throw new Error('The document is larger than 10 MB.');
    const body = new FormData();
    for (const [key, value] of Object.entries(form)) body.set(key, value);
    body.set('document', file);
    const { id } = await api.post('/requests', body);
    navigate(`/requests/${id}`);
  });
  const needsAmount = NEEDS_AMOUNT.includes(form.category);

  return (
    <>
      <PageHead title="New request">The document and details are fixed once you submit. To change something, withdraw it and submit again.</PageHead>
      <div className="split">
        <Card>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <Input label="Title" required maxLength={120} value={form.title} onChange={set('title')} />
            <div className="pair">
              <Select label="Category" options={CATEGORIES} value={form.category} onChange={set('category')} />
              <Input label={`Amount (${config.currency})`} optional={!needsAmount} required={needsAmount} type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={set('amount')} />
            </div>
            <Textarea label="What is this for?" required maxLength={5000} value={form.description} onChange={set('description')} />
            <DocumentPicker file={file} onPick={setFile} />
            <ErrorNotice error={error} />
            <div className="actions"><Button type="submit" busy={busy}>Submit for approval</Button><Button variant="quiet" onClick={() => navigate(-1)}>Cancel</Button></div>
          </form>
        </Card>
        <Card title="Who will approve this"><ChainPreview category={form.category} amount={form.amount} /></Card>
      </div>
    </>
  );
}
