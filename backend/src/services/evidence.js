import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import yazl from 'yazl';
import { AppError } from '../errors.js';
import { renderCertificate } from '../evidence/certificate.js';
import { sha256 } from '../lib/crypto.js';
import { sealPayload } from './audit.js';
import { contentText } from './requests.js';

const asset = (name) => readFile(new URL(`../evidence/${name}`, import.meta.url));

function zip(files) {
  return new Promise((resolve, reject) => {
    const archive = new yazl.ZipFile();
    for (const [name, data] of files) archive.addBuffer(Buffer.from(data), name, { mode: name.endsWith('.sh') ? 0o100755 : 0o100644 });
    archive.end();
    const chunks = [];
    archive.outputStream.on('data', (chunk) => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
}

export class Evidence {
  constructor({ config, keys, tsa, requests }) {
    Object.assign(this, { config, keys, tsa, requests });
  }

  verifyUrl(request) {
    return `${this.config.publicUrl}/verify/${request.publicId}`;
  }

  async build(request) {
    if (!['approved', 'rejected'].includes(request.status)) {
      throw new AppError(409, 'not_finished', 'The evidence pack is available once the request is approved or rejected.');
    }
    const id = String(request._id);
    const [verification, document, events, timestampCa] = await Promise.all([
      this.requests.verify(id),
      this.requests.documents.findOne({ _id: request._id }),
      this.requests.events.find({ target: id }).sort({ seq: 1 }).project({ _id: 0 }).toArray(),
      readFile(this.tsa.caFile),
    ]);
    if (!document) throw new AppError(409, 'document_missing', 'The stored document is gone, so there is no complete evidence to export.');
    const files = new Map([
      ['README.txt', await asset('README.txt')],
      ['certificate.pdf', await renderCertificate({ request, verification, verifyUrl: this.verifyUrl(request) })],
      [`document/${request.document.filename}`, document.data.buffer],
      ['request.json', contentText(request)],
      ['audit/events.json', JSON.stringify(events, null, 2)],
      ['trust/signing-ca.crt', this.keys.caPem],
      ['trust/platform.crt', this.keys.platformCertPem],
      ['trust/timestamp-ca.crt', timestampCa],
      ['verify.sh', await asset('verify.sh')],
    ]);
    for (const [i, step] of request.steps.entries()) {
      if (!step.decidedAt) continue;
      const dir = `decisions/step-${i + 1}`;
      files.set(`${dir}/payload.json`, step.payload);
      files.set(`${dir}/signature.sig`, Buffer.from(step.signature, 'base64'));
      files.set(`${dir}/certificate.crt`, step.certPem);
      files.set(`${dir}/timestamp.tsr`, Buffer.from(step.tsToken, 'base64'));
    }
    const seal = verification.seal && (await this.requests.seals.findOne({ seq: verification.seal.seq }));
    if (seal) {
      files.set('audit/seal.json', sealPayload(seal));
      files.set('audit/seal.sig', Buffer.from(seal.signature, 'base64'));
      files.set('audit/seal.tsr', Buffer.from(seal.tsToken, 'base64'));
    }
    files.set('MANIFEST.sha256', [...files].map(([name, data]) => `${sha256(Buffer.from(data))}  ${name}\n`).join(''));
    return zip(files);
  }

  /** For anyone holding the link: proof of who and when, and nothing about what it was for. */
  async publicView(publicId) {
    const request = await this.requests.collection.findOne({ publicId: String(publicId) });
    if (!request) throw new AppError(404, 'not_found', 'No request matches this verification link.');
    const { checks, ok, seal, checkedAt } = await this.requests.verify(String(request._id));
    const fingerprint = (pem) => new X509Certificate(pem).fingerprint256;
    return {
      ref: request.ref, status: request.status, documentSha256: request.document.sha256,
      submittedBy: request.submittedBy.name, submittedAt: request.createdAt, closedAt: request.closedAt,
      steps: request.steps.map((s) => ({
        label: s.label, role: s.role, status: s.status, name: s.decidedBy?.name ?? null, onBehalfOf: s.onBehalfOf?.name ?? null,
        decidedAt: s.decidedAt ?? null, method: s.mfaMethod ?? null, timestamp: s.tsTime ?? null,
      })),
      verification: { ok, seal, checkedAt, checks },
      trust: { signingCa: fingerprint(this.keys.caPem), timestampCa: fingerprint(await readFile(this.tsa.caFile)) },
    };
  }
}
