import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class TsaUnavailable extends Error {
  constructor(cause) {
    super('The timestamp service is unavailable', { cause });
  }
}

/** RFC 3161 client. OpenSSL does the parsing and checking; we only move bytes. */
export class TsaClient {
  constructor({ url, caFile }) {
    this.url = url;
    this.caFile = caFile;
  }

  async stamp(digestHex) {
    return this.#inTempDir(async (dir) => {
      const query = path.join(dir, 'query.tsq');
      const reply = path.join(dir, 'reply.tsr');
      try {
        await run('openssl', ['ts', '-query', '-digest', digestHex, '-sha256', '-cert', '-out', query]);
        const response = await fetch(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/timestamp-query' },
          body: await readFile(query),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        await writeFile(reply, bytes);
        // Checking against the query also checks the nonce, so an old reply cannot be replayed to us.
        await run('openssl', ['ts', '-verify', '-queryfile', query, '-in', reply, '-CAfile', this.caFile]);
        return { token: bytes.toString('base64'), ...(await describe(reply)) };
      } catch (error) {
        throw new TsaUnavailable(error);
      }
    });
  }

  async verify(digestHex, tokenB64) {
    return this.#inTempDir(async (dir) => {
      const reply = path.join(dir, 'reply.tsr');
      try {
        await writeFile(reply, Buffer.from(tokenB64, 'base64'));
        await run('openssl', ['ts', '-verify', '-digest', digestHex, '-in', reply, '-CAfile', this.caFile]);
        return { ok: true, time: (await describe(reply)).time };
      } catch {
        return { ok: false, time: null };
      }
    });
  }

  async #inTempDir(fn) {
    const dir = await mkdtemp(path.join(tmpdir(), 'tsa-'));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

async function describe(replyFile) {
  const { stdout } = await run('openssl', ['ts', '-reply', '-in', replyFile, '-text']);
  return {
    time: new Date(stdout.match(/^Time stamp: (.+)$/m)[1]).toISOString(),
    serial: stdout.match(/^Serial number: (\S+)$/m)[1],
  };
}
