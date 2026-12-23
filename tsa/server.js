// A small RFC 3161 time-stamping authority: HTTP in front of `openssl ts`.
// It runs as its own service with its own key, so the application cannot backdate a signature by itself.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAX_QUERY_BYTES = 4096;

const config = (dir) => `
[req]
distinguished_name = dn
prompt = no
[dn]
O = Flow ApprovalChain
CN = placeholder
[ca_ext]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
[tsa_ext]
basicConstraints = CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,timeStamping
[tsa]
default_tsa = tsa_config
[tsa_config]
serial = ${dir}/serial
signer_cert = ${dir}/tsa.crt
signer_key = ${dir}/tsa.key
certs = ${dir}/ca.crt
signer_digest = sha256
default_policy = 1.3.6.1.4.1.99999.1.1
digests = sha256, sha384, sha512
accuracy = secs:1
ordering = no
tsa_name = yes
ess_cert_id_chain = no
ess_cert_id_alg = sha256
`;

async function createKeys(dir) {
  const file = (name) => path.join(dir, name);
  const conf = file('openssl.cnf');
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-sha256', '-days', '7300', '-config', conf,
    '-extensions', 'ca_ext', '-subj', '/O=Flow ApprovalChain/CN=ApprovalChain Timestamp Root', '-keyout', file('ca.key'), '-out', file('ca.crt')]);
  await run('openssl', ['req', '-new', '-newkey', 'rsa:3072', '-nodes', '-sha256', '-config', conf,
    '-subj', '/O=Flow ApprovalChain/CN=ApprovalChain Timestamp Authority', '-keyout', file('tsa.key'), '-out', file('tsa.csr')]);
  await run('openssl', ['x509', '-req', '-in', file('tsa.csr'), '-CA', file('ca.crt'), '-CAkey', file('ca.key'), '-CAcreateserial',
    '-sha256', '-days', '3650', '-extfile', conf, '-extensions', 'tsa_ext', '-out', file('tsa.crt')]);
  await rm(file('ca.key')); // the root has done its one job; keeping it would only be a risk
  await writeFile(file('serial'), '01\n');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_QUERY_BYTES) reject(Object.assign(new Error('query too large'), { status: 413 }));
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function createTsa(dir) {
  await mkdir(dir, { recursive: true });
  const conf = path.join(dir, 'openssl.cnf');
  await writeFile(conf, config(dir));
  if (!existsSync(path.join(dir, 'tsa.crt'))) await createKeys(dir);

  async function reply(query) {
    const work = await mkdtemp(path.join(dir, 'job-'));
    try {
      await writeFile(path.join(work, 'q'), query);
      await run('openssl', ['ts', '-reply', '-config', conf, '-queryfile', path.join(work, 'q'), '-out', path.join(work, 'r')]);
      return await readFile(path.join(work, 'r'));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  let queue = Promise.resolve(); // one at a time: openssl keeps the serial number in a file
  const app = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return res.end('ok');
      if (req.method !== 'POST') return res.writeHead(405).end();
      const query = await readBody(req);
      const job = queue.then(() => reply(query));
      queue = job.catch(() => {});
      const body = await job;
      res.writeHead(200, { 'content-type': 'application/timestamp-reply' }).end(body);
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', message: error.message }));
      if (!res.headersSent) res.writeHead(error.status ?? 500);
      res.end();
    }
  });
  return { app, caFile: path.join(dir, 'ca.crt') };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { app, caFile } = await createTsa(process.env.TSA_DIR ?? '/data');
  // Only the public root certificate is shared with the API.
  if (process.env.TSA_PUBLIC_DIR) await copyFile(caFile, path.join(process.env.TSA_PUBLIC_DIR, 'ca.crt'));
  app.listen(3161, () => console.log(JSON.stringify({ level: 'info', message: 'timestamp authority listening on 3161' })));
  process.on('SIGTERM', () => app.close(() => process.exit(0)));
}
