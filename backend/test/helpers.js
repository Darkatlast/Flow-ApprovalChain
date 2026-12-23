import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MongoClient } from 'mongodb';

const HOST = process.env.TEST_MONGO_HOST ?? '127.0.0.1:27018';
export const APP_MONGO_URL = `mongodb://approvalchain:test-app@${HOST}/?authSource=admin`;
const ROOT_MONGO_URL = `mongodb://root:test-root@${HOST}/?authSource=admin`;

/** Root connection: used to reset between tests and to play an attacker who owns the database. */
export async function rootClient() {
  return new MongoClient(ROOT_MONGO_URL, { serverSelectionTimeoutMS: 5000 }).connect();
}

export async function resetDatabases() {
  const root = await rootClient();
  await root.db('approvalchain').dropDatabase();
  await root.db('approvalchain_audit').dropDatabase();
  await root.close();
}

export const tempDir = (name) => mkdtempSync(path.join(tmpdir(), `approvalchain-${name}-`));

export const MASTER_KEY = Buffer.alloc(32, 7);

/** Start an Express app on a free port. */
export async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
