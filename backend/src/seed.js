import { sampleDocument } from './lib/sampleDocument.js';
import { currentStep, totp } from './services/mfa.js';
import { ownerOf } from './services/users.js';

export const DEMO_PASSWORD = 'Admin@123';
const DEMO_IP = '127.0.0.1';

/** Create the first administrator on an empty system. Never touches an existing one. */
export async function ensureAdmin({ config, users, audit, db }) {
  const people = db.main.collection('users');
  const hasDemoAccounts = Boolean(await people.findOne({ demo: true }));
  if (!config.demoMode && hasDemoAccounts) {
    throw new Error('This database holds demo accounts whose password is public. Start real use on an empty database: docker compose down -v');
  }
  if (config.demoMode && !hasDemoAccounts && (await people.findOne())) {
    throw new Error('This database holds real accounts, so demo mode will not start on it.');
  }
  if (await db.main.collection('users').findOne({ role: 'admin' })) return;
  const admin = await users.create({
    ...config.admin, name: 'Platform Admin', role: 'admin', department: 'Security', title: 'Platform administrator',
  });
  if (config.demoMode) await users.update(admin._id, { demo: true });
  await audit.append({ action: 'system.initialised', details: { demoMode: config.demoMode } });
}

const step = (role, label, sameDepartment = false) => ({ role, label, sameDepartment });
const MANAGER = step('manager', 'Line manager', true);
const FINANCE = step('finance', 'Finance review');
const DIRECTOR = step('director', 'Director sign-off');
const policy = (name, priority, conditions, steps, description) => ({
  name, priority, active: true, steps, description, conditions: { categories: [], departments: [], minAmount: null, maxAmount: null, ...conditions },
});
const POLICIES = [
  policy('Spending of 5,000 and above', 20, { categories: ['purchase', 'expense'], minAmount: 5000 }, [MANAGER, FINANCE, DIRECTOR], 'Larger spending needs the full chain.'),
  policy('Spending under 5,000', 10, { categories: ['purchase', 'expense'], maxAmount: 5000 }, [MANAGER, FINANCE], 'Everyday spending.'),
  policy('Contracts', 10, { categories: ['contract'] }, [MANAGER, DIRECTOR], 'Anything that binds the company.'),
  policy('Everything else', 0, {}, [MANAGER, DIRECTOR], 'Used when no other policy matches.'),
];

const PEOPLE = {
  sara: { name: 'Sara Ahmed', email: 'employee@approvalchain.test', role: 'employee', department: 'Operations', title: 'Operations Analyst' },
  omar: { name: 'Omar Siddiqui', email: 'manager@approvalchain.test', role: 'manager', department: 'Operations', title: 'Operations Manager' },
  hina: { name: 'Hina Tariq', email: 'manager2@approvalchain.test', role: 'manager', department: 'Operations', title: 'Logistics Manager' },
  bilal: { name: 'Bilal Khan', email: 'finance@approvalchain.test', role: 'finance', department: 'Finance', title: 'Finance Controller' },
  nadia: { name: 'Nadia Hussain', email: 'director@approvalchain.test', role: 'director', department: 'Executive', title: 'Managing Director' },
};

const REQUESTS = [
  {
    by: 'sara', title: 'Endpoint protection licences, 12 months', category: 'purchase', amount: 18400,
    description: 'Renewal for 230 devices. The current licence ends next month and the supplier has held last year’s price.',
    file: 'endpoint-protection-quote.pdf',
    document: { kind: 'Quotation', number: 'Q-20418', from: 'Northgate Security Supplies', lines: [['Endpoint protection, 230 seats, 12 months', 16100], ['Priority support', 2300]], notes: 'Price held for 30 days.' },
    decisions: [['omar', 'approve', 'Needed before the current licence lapses.'], ['bilal', 'approve', 'Within the security budget.'], ['nadia', 'approve', '']],
  },
  {
    by: 'sara', title: 'Team offsite venue', category: 'expense', amount: 3200,
    description: 'Venue and lunch for 24 people, one day.',
    file: 'venue-invoice.pdf',
    document: { kind: 'Pro forma invoice', number: 'PF-0092', from: 'Lakeside Conference Centre', lines: [['Main hall, full day', 2000], ['Lunch for 24', 1200]], notes: 'Payment due 14 days before the event.' },
    decisions: [['hina', 'approve', ''], ['bilal', 'reject', 'The training budget is already spent this quarter. Please resubmit in January.']],
  },
  {
    by: 'sara', title: 'Penetration testing agreement', category: 'contract', amount: null,
    description: 'Annual external test of the customer portal. Legal has reviewed the liability clause.',
    file: 'penetration-testing-agreement.pdf',
    document: { kind: 'Service agreement', number: 'SA-311', from: 'Redwood Assurance', lines: [], notes: '1. Scope. External testing of the customer portal over ten working days.\n\n2. Authorisation. Testing begins only after written approval by the client.\n\n3. Confidentiality. Findings are shared with named contacts only.\n\n4. Liability. Limited to the fees paid under this agreement.' },
    decisions: [['omar', 'approve', 'Scope matches what we agreed.']],
  },
  {
    by: 'sara', title: 'Cloud hosting renewal', category: 'purchase', amount: 12900,
    description: 'One-year commitment for the production environment, 18% below pay-as-you-go.',
    file: 'hosting-renewal.pdf',
    document: { kind: 'Quotation', number: 'CH-7781', from: 'Meridian Cloud', lines: [['Compute commitment, 12 months', 10400], ['Backup storage', 2500]], notes: 'Commitment starts on the date of signature.' },
    decisions: [['hina', 'approve', '']],
  },
  {
    by: 'sara', title: 'Replacement laptops for the field team', category: 'purchase', amount: 7450,
    description: 'Five laptops to replace units that are out of warranty.',
    file: 'laptop-quote.pdf',
    document: { kind: 'Quotation', number: 'Q-55120', from: 'Harbour Office Systems', lines: [['Laptop, 14 inch, five units', 6950], ['Docking stations, five units', 500]], notes: 'Delivery within ten working days.' },
    decisions: [],
  },
  {
    by: 'omar', title: 'Log monitoring subscription', category: 'purchase', amount: 4850,
    description: 'Twelve-month subscription for the operations team.',
    file: 'monitoring-subscription.pdf',
    document: { kind: 'Quotation', number: 'LM-0467', from: 'Clearwater Monitoring', lines: [['Subscription, 12 months', 4850]], notes: 'Includes onboarding.' },
    decisions: [],
    selfApproval: true, // Omar tries to approve this himself, and the platform refuses
  },
];

/**
 * Sample people, policies and requests. Everything goes through the same services as real use,
 * so the signatures, timestamps and audit entries are genuine. Runs once.
 */
export async function seedDemo(services) {
  const { config, db, users, policies, requests, mfa, vault, audit } = services;
  const meta = db.main.collection('meta');
  if (await meta.findOne({ _id: 'demo-seeded' })) return;
  if (await meta.findOne({ _id: 'demo-started' })) {
    throw new Error('The sample data was interrupted halfway. Start over with an empty database: docker compose down -v');
  }
  await meta.insertOne({ _id: 'demo-started', at: new Date() });

  const admin = await users.collection.findOne({ role: 'admin' });
  for (const item of POLICIES) await policies.create(item, admin, DEMO_IP);

  const secrets = {};
  const ids = {};
  for (const [key, person] of Object.entries(PEOPLE)) {
    const user = await users.create({ ...person, password: DEMO_PASSWORD });
    ids[key] = user._id;
    secrets[key] = (await mfa.setupTotp(user)).secret;
    const totpRecord = { secretEnc: vault.seal(secrets[key], ownerOf(user)), lastStep: 0, confirmedAt: new Date(), demo: true };
    await users.update(user._id, { demo: true, pendingTotp: null, totp: totpRecord });
  }

  const date = new Date().toISOString().slice(0, 10);
  for (const { by, document, file, decisions, selfApproval, ...fields } of REQUESTS) {
    const submitter = await users.byId(ids[by]);
    const data = await sampleDocument({ ...document, to: 'Operations department', date, currency: config.currency });
    const request = await requests.submit({
      user: submitter, fields, ip: DEMO_IP, document: { filename: file, mime: 'application/pdf', size: data.length, data },
    });
    const id = String(request._id);
    for (const [key, decision, comment] of decisions) {
      await users.update(ids[key], { 'totp.lastStep': 0 }); // one code per 30 seconds would make seeding slow
      const user = await users.byId(ids[key]);
      await requests.readDocument({ user, id, ip: DEMO_IP });
      // Nobody really read these in milliseconds; without this every sample decision would be flagged as rushed.
      await requests.views.updateOne({ requestId: request._id, userId: user._id }, { $set: { firstAt: new Date(Date.now() - 300_000) } });
      const current = await requests.get(id);
      await requests.authorise({ user, request: current, ip: DEMO_IP });
      await mfa.verifyTotp(user, totp(secrets[key], currentStep()));
      const { token } = await requests.grant({ user, request: current, decision, mfaMethod: 'authenticator app', ip: DEMO_IP });
      await requests.decide({ user, id, token, decision, comment, ip: DEMO_IP, userAgent: 'demo data' });
    }
    if (selfApproval) await requests.authorise({ user: submitter, request, ip: DEMO_IP }).catch(() => {});
  }
  await meta.insertOne({ _id: 'demo-seeded', at: new Date() });
  await audit.append({ action: 'system.demo_data_created', details: { requests: REQUESTS.length } });
  await audit.sealIfNeeded();
}
