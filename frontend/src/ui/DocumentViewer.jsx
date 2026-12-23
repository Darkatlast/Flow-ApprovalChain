import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatBytes } from '../format.js';
import { Card, Notice } from './index.jsx';

export function DocumentViewer({ id, document: file }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let current = true;
    let url;
    api.blob(`/requests/${id}/document`).then(async (blob) => {
      const text = file.mime === 'text/plain' ? await blob.text() : null;
      if (!current) return;
      url = URL.createObjectURL(blob);
      setState({ url, text });
    }, (error) => current && setState({ error }));
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [id, file.mime]);

  const open = <a className="button button-quiet" href={`/api/requests/${id}/document`} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true" />Open</a>;
  let body;
  if (state.error) body = <div className="viewer-message"><Notice tone="danger" title="This document cannot be shown">{state.error.message}</Notice></div>;
  else if (!state.url) body = <div className="viewer-message" aria-busy="true"><span className="spinner" /></div>;
  else if (state.text !== null) body = <pre className="viewer-text">{state.text}</pre>;
  else if (file.mime.startsWith('image/')) body = <div className="viewer-image"><img src={state.url} alt={file.filename} /></div>;
  else if (navigator.pdfViewerEnabled === false) body = <div className="viewer-message"><p>This browser shows PDFs in their own tab.</p>{open}</div>;
  else body = <iframe className="viewer-frame" src={`${state.url}#navpanes=0&view=FitH`} title={file.filename} />;
  return <Card flush title={<>{file.filename} <small className="muted">{formatBytes(file.size)}</small></>} action={open}>{body}</Card>;
}
