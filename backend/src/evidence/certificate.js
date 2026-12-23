import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const NAVY = '#12243d';
const TEAL = '#0f766e';
const RED = '#b42318';
const MUTED = '#5b6b7f';
const LINE = '#d9e0e8';
const LEFT = 48;
const WIDTH = 595.28 - LEFT * 2;

const when = (date) => `${new Date(date).toISOString().slice(0, 19).replace('T', ' ')} UTC`;

/** The human-readable summary in the evidence pack. */
export async function renderCertificate({ request: r, verification, verifyUrl }) {
  const doc = new PDFDocument({ size: 'A4', margin: LEFT, bufferPages: true, info: { Title: `Approval certificate ${r.ref}`, Author: 'Flow ApprovalChain' } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve) => { doc.on('end', resolve); });

  const approved = r.status === 'approved';
  doc.rect(0, 0, 595.28, 96).fill(NAVY);
  doc.fill('#fff').font('Helvetica-Bold').fontSize(20).text('Approval certificate', LEFT, 32);
  doc.font('Helvetica').fontSize(10).fillColor('#b9c6d8').text(`Flow ApprovalChain  |  ${r.ref}`, LEFT, 58);
  doc.image(await QRCode.toBuffer(verifyUrl, { margin: 1, width: 220 }), 595.28 - LEFT - 64, 16, { width: 64 });

  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(15).text(r.title, LEFT, 120, { width: WIDTH });
  doc.moveDown(0.3).fontSize(11).fillColor(approved ? TEAL : RED).text(approved ? 'Approved by every step of the chain' : 'Rejected');
  doc.moveDown(0.8);

  const row = (label, value, font = 'Helvetica') => {
    const y = doc.y;
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(label, LEFT, y, { width: 110 });
    doc.font(font).fontSize(font === 'Courier' ? 8 : 9).fillColor(NAVY).text(value, LEFT + 115, y, { width: WIDTH - 115 });
    doc.y = Math.max(doc.y, y + 12) + 3;
  };
  row('Submitted by', `${r.submittedBy.name}, ${r.submittedBy.title} (${r.department})`);
  row('Submitted at', when(r.createdAt));
  if (r.amount !== null) row('Amount', `${r.currency} ${r.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  row('Policy', `${r.policy.name}, version ${r.policy.version}`);
  row('Document', r.document.filename);
  row('Document SHA-256', r.document.sha256, 'Courier');
  row('Content hash', r.contentHash, 'Courier');

  const heading = (text) => {
    if (doc.y > 690) doc.addPage();
    doc.moveDown(1).font('Helvetica-Bold').fontSize(11).fillColor(TEAL).text(text, LEFT);
    doc.moveTo(LEFT, doc.y + 3).lineTo(LEFT + WIDTH, doc.y + 3).lineWidth(0.7).stroke(LINE);
    doc.y += 10;
  };
  heading('Decisions');
  for (const [i, step] of r.steps.entries()) {
    if (doc.y > 660) doc.addPage();
    if (!step.decidedAt) { row(`${i + 1}. ${step.label}`, 'Not reached'); continue; }
    const y = doc.y;
    const color = step.status === 'approved' ? TEAL : RED;
    doc.circle(LEFT + 8, y + 8, 8).fill(color);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#fff').text(String(i + 1), LEFT, y + 5, { width: 16, align: 'center' });
    doc.fontSize(10).fillColor(NAVY).text(`${step.decidedBy.name}, ${step.decidedBy.title}`, LEFT + 28, y + 3, { width: 300 });
    doc.fillColor(color).text(step.status === 'approved' ? 'Approved' : 'Rejected', LEFT, y + 3, { width: WIDTH, align: 'right' });
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
    const line = (text) => doc.text(text, LEFT + 28, doc.y + 1, { width: WIDTH - 28 });
    line(`${step.label}${step.onBehalfOf ? `, on behalf of ${step.onBehalfOf.name}` : ''}`);
    line(`Signed ${when(step.decidedAt)}, confirmed with ${step.mfaMethod}, from ${step.ip}`);
    line(`Trusted timestamp ${when(step.tsTime)}, serial ${step.tsSerial}`);
    if (step.comment) line(`Comment: ${step.comment}`);
    doc.y += 10;
  }

  heading('Checks when this certificate was made');
  for (const check of verification.checks) {
    if (doc.y > 760) doc.addPage();
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(check.ok ? TEAL : RED).text(check.ok ? 'Passed' : 'FAILED', LEFT, y, { width: 50 });
    doc.font('Helvetica').fillColor(NAVY).text(check.label, LEFT + 52, y, { width: WIDTH - 52 });
    doc.y += 2;
  }
  doc.moveDown(1).font('Helvetica').fontSize(8.5).fillColor(MUTED)
    .text('This page is a summary. The proof is in the signatures and timestamps in the same pack: run verify.sh, or check online at', LEFT, doc.y, { width: WIDTH });
  doc.fillColor(TEAL).text(verifyUrl, { link: verifyUrl });
  doc.end();
  await finished;
  return Buffer.concat(chunks);
}
