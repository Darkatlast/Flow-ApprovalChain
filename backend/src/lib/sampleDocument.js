import PDFDocument from 'pdfkit';

/** A plausible one-page business document for the demo data. */
export async function sampleDocument({ kind, number, from, to, date, lines, currency, notes }) {
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `${kind} ${number}`, Author: from } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve) => { doc.on('end', resolve); });
  const money = (n) => `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

  doc.font('Helvetica-Bold').fontSize(18).fillColor('#1f2937').text(from);
  doc.font('Helvetica').fontSize(10).fillColor('#6b7280').text('Sample document for demonstration. Not a real transaction.');
  doc.font('Helvetica-Bold').fontSize(26).fillColor('#1f2937').text(kind, 56, 130);
  doc.font('Helvetica').fontSize(10).fillColor('#374151').text(`Number: ${number}\nDate: ${date}\nPrepared for: ${to}`, 56, 170, { lineGap: 4 });

  let y = 245;
  if (lines.length) {
    doc.rect(56, y, 483, 24).fill('#eef2f6');
    doc.fillColor('#374151').font('Helvetica-Bold').text('Description', 66, y + 8).text('Amount', 400, y + 8, { width: 129, align: 'right' });
    doc.font('Helvetica');
    for (const [label, value] of lines) {
      y += 28;
      doc.fillColor('#1f2937').text(label, 66, y + 6, { width: 320 }).text(money(value), 400, y + 6, { width: 129, align: 'right' });
      doc.moveTo(56, y + 25).lineTo(539, y + 25).lineWidth(0.5).stroke('#d1d5db');
    }
    y += 40;
    doc.font('Helvetica-Bold').fontSize(12).text('Total', 66, y).text(money(lines.reduce((sum, [, v]) => sum + v, 0)), 350, y, { width: 179, align: 'right' });
    y += 50;
  }
  doc.font('Helvetica').fontSize(10.5).fillColor('#374151').text(notes, 56, y, { width: 483, lineGap: 5 });
  doc.end();
  await finished;
  return Buffer.concat(chunks);
}
