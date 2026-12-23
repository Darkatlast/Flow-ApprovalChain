import { ObjectId } from 'mongodb';
import { createTsa } from '../../tsa/server.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createServices } from '../src/services/index.js';
import { totp } from '../src/services/mfa.js';
import { APP_MONGO_URL, MASTER_KEY, listen, resetDatabases, rootClient, tempDir } from './helpers.js';

export const PASSWORD = 'Correct-Horse-1';
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

/** A running system with one person per role, a second manager, and three policies. */
export async function createWorld(env = {}) {
  await resetDatabases();
  const tsa = await createTsa(tempDir('tsa'));
  const tsaHttp = await listen(tsa.app);
  const config = loadConfig({
    MONGO_URL: APP_MONGO_URL, MASTER_KEY: MASTER_KEY.toString('base64'), PUBLIC_URL: 'http://localhost:8088',
    TSA_URL: tsaHttp.url, TSA_CA_FILE: tsa.caFile, DEMO_MODE: 'true', RATE_LIMIT: 'false', LOG_LEVEL: 'silent', ...env,
  });
  const services = await createServices(config);
  const root = await rootClient();
  const { users, policies, vault, db } = services;

  const people = {};
  const add = async (key, name, role, department) => {
    people[key] = await users.create({ name, email: `${key}@example.test`, role, department, title: role, password: PASSWORD });
  };
  await add('admin', 'Admin', 'admin', 'Security');
  await add('sara', 'Sara Ahmed', 'employee', 'Operations');
  await add('omar', 'Omar Siddiqui', 'manager', 'Operations');
  await add('hina', 'Hina Tariq', 'manager', 'Operations');
  await add('zoya', 'Zoya Malik', 'manager', 'Marketing');
  await add('bilal', 'Bilal Khan', 'finance', 'Finance');
  await add('nadia', 'Nadia Hussain', 'director', 'Executive');

  const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  for (const user of Object.values(people).filter((u) => u.role !== 'admin')) {
    await db.main.collection('users').updateOne({ _id: user._id }, {
      $set: { totp: { secretEnc: vault.seal(secret, `user:${user._id}`), lastStep: 0, confirmedAt: new Date() } },
    });
  }
  const step = (role, sameDepartment = false) => ({ role, label: `${role} approval`, sameDepartment });
  await policies.create({ name: 'Large purchase', priority: 20, active: true, conditions: { categories: ['purchase'], departments: [], minAmount: 5000, maxAmount: null }, steps: [step('manager', true), step('finance'), step('director')] }, people.admin);
  await policies.create({ name: 'Small purchase', priority: 10, active: true, conditions: { categories: ['purchase'], departments: [], minAmount: null, maxAmount: 5000 }, steps: [step('manager', true), step('finance')] }, people.admin);
  await policies.create({ name: 'Contract', priority: 10, active: true, conditions: { categories: ['contract'], departments: [], minAmount: null, maxAmount: null }, steps: [step('manager', true), step('manager', true)] }, people.admin);

  const http = await listen(createApp(services));

  class Client {
    constructor(user) { this.user = user; this.cookies = new Map(); }

    async call(method, path, body, headers = {}) {
      const isForm = body instanceof FormData;
      const response = await fetch(http.url + path, {
        method, redirect: 'manual',
        headers: {
          'x-approvalchain': '1',
          cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(body && !isForm ? { 'content-type': 'application/json' } : {}), ...headers,
        },
        body: isForm ? body : body && JSON.stringify(body),
      });
      for (const line of response.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
        if (value) this.cookies.set(name, value); else this.cookies.delete(name);
      }
      const type = response.headers.get('content-type') ?? '';
      const data = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, body: data };
    }

    get(path) { return this.call('GET', path); }
    post(path, body = {}) { return this.call('POST', path, body); }

    submit(fields = {}, file = { bytes: PDF, name: 'invoice.pdf', type: 'application/pdf' }) {
      const form = new FormData();
      const all = { title: 'Laptop order', category: 'purchase', amount: '1200', description: 'Five laptops', ...fields };
      for (const [k, v] of Object.entries(all)) form.set(k, v);
      if (file) form.set('document', new Blob([file.bytes], { type: file.type }), file.name);
      return this.call('POST', '/api/requests', form);
    }

    /** The current authenticator code. Forgets the last use so tests need not wait 30 seconds. */
    async code() {
      await db.main.collection('users').updateOne({ _id: this.user._id }, { $set: { 'totp.lastStep': 0 } });
      return totp(secret, Math.floor(Date.now() / 30_000));
    }

    async stepUp(id, decision = 'approve') {
      return this.post(`/api/requests/${id}/stepup/totp`, { decision, code: await this.code() });
    }

    async decide(id, decision = 'approve', comment = 'ok') {
      const granted = await this.stepUp(id, decision);
      if (granted.status !== 200) return granted;
      return this.post(`/api/requests/${id}/decision`, { token: granted.body.token, decision, comment });
    }
  }

  const anonymous = () => new Client(null);
  const as = async (key) => {
    const client = new Client(people[key]);
    const response = await client.post('/api/auth/login', { email: people[key].email, password: PASSWORD });
    if (response.status !== 200) throw new Error(`login ${key}: ${response.status} ${JSON.stringify(response.body)}`);
    return client;
  };
  return {
    config, services, people, root, as, anonymous, tsaHttp, url: http.url, id: (hex) => new ObjectId(hex),
    async close() {
      await http.close(); await tsaHttp.close(); await services.close(); await root.close();
    },
  };
}
