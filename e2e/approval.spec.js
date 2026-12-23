import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const people = {
  admin: 'admin@gmail.com', employee: 'employee@approvalchain.test', manager: 'manager@approvalchain.test',
  manager2: 'manager2@approvalchain.test', finance: 'finance@approvalchain.test', director: 'director@approvalchain.test',
};
const pdf = { name: 'quote.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') };

/** Sign in as someone in their own browser profile. */
async function as(browser, who, options = {}) {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (error) => { throw error; });
  await page.goto('/');
  await page.getByLabel('Email').fill(people[who]);
  await page.getByLabel('Password').fill('Admin@123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.content h1')).toBeVisible();
  return page;
}

async function code(page, who) {
  let found;
  await expect.poll(async () => {
    const { people: phones } = await (await page.request.get('/api/demo/authenticator')).json();
    found = phones.find((p) => p.email === people[who]).code;
    return found;
  }, { timeout: 40_000 }).not.toBeNull();
  return found;
}

async function submit(page, title, amount) {
  await page.goto('/requests/new');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel(/Amount/).fill(String(amount));
  await page.getByLabel('What is this for?').fill('Browser test');
  await page.locator('input[type=file]').setInputFiles(pdf);
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  return page.url();
}

async function decideWithCode(page, who, url, button = 'Approve') {
  await page.goto(url);
  await page.getByRole('button', { name: button, exact: true }).click();
  if (button === 'Reject') await page.getByLabel('Why are you rejecting this?').fill('Not this quarter');
  await page.getByLabel(/Six-digit code/).fill(await code(page, who));
  await page.getByRole('button', { name: `${button} and sign` }).click();
  await expect(page.getByText(/(Approved|Rejected) and signed/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
}

test('a request goes through the whole chain and anyone can verify it', async ({ browser }) => {
  const employee = await as(browser, 'employee');
  const url = await submit(employee, 'Full chain', 9000);
  for (const who of ['manager', 'finance', 'director']) await decideWithCode(await as(browser, who), who, url);

  await employee.goto(url);
  await expect(employee.locator('.page-action').getByText('Approved')).toBeVisible();
  await expect(employee.getByText('Every check passes')).toBeVisible();

  const download = employee.waitForEvent('download');
  await employee.getByRole('link', { name: 'Download evidence pack' }).click();
  const dir = mkdtempSync(path.join(tmpdir(), 'evidence-'));
  await (await download).saveAs(path.join(dir, 'pack.zip'));
  execFileSync('unzip', ['-q', 'pack.zip'], { cwd: dir });
  expect(execFileSync('bash', ['verify.sh'], { cwd: dir }).toString()).toContain('all checks passed');

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(await employee.getByRole('link', { name: 'Public verification page' }).getAttribute('href'));
  await expect(visitor.getByRole('heading', { name: 'Genuine approval' })).toBeVisible();
  await visitor.locator('input[type=file]').setInputFiles(pdf);
  await expect(visitor.getByText('Same document', { exact: true })).toBeVisible();
  await visitor.locator('input[type=file]').setInputFiles({ ...pdf, buffer: Buffer.concat([pdf.buffer, Buffer.from(' ')]) });
  await expect(visitor.getByText('Different document', { exact: true })).toBeVisible();
});

test('a passkey can be added and used to approve', async ({ browser }) => {
  const url = await submit(await as(browser, 'employee'), 'Passkey approval', 100);
  const page = await as(browser, 'manager2');
  const keyName = `Key ${Date.now()}`;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto('/account');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill(keyName);
  await page.getByLabel('Your password').fill('Admin@123');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(keyName)).toBeVisible();

  await page.goto(url);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and sign' }).click();
  await expect(page.getByRole('heading', { name: 'Approved and signed' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(/Confirmed with passkey/)).toBeVisible();
  await page.goto('/account');
  await page.getByRole('listitem').filter({ hasText: keyName }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(keyName)).toBeHidden();
});

test('self-approval is blocked and the administrator sees it', async ({ browser }) => {
  const manager = await as(browser, 'manager');
  await submit(manager, 'My own request', 120);
  await expect(manager.getByText('You cannot decide this request')).toBeVisible();
  await manager.getByRole('button', { name: 'Try anyway' }).click();
  await manager.getByLabel(/Six-digit code/).fill('123456');
  await manager.getByRole('button', { name: 'Approve and sign' }).click();
  await expect(manager.getByRole('heading', { name: 'Blocked by separation of duties' })).toBeVisible();

  const admin = await as(browser, 'admin');
  await admin.locator('.alert-row', { hasText: 'Tried to approve their own request' }).first().getByRole('button', { name: 'Review' }).click();
  await admin.getByLabel('What did you find?').fill('Spoke to Omar');
  await admin.getByRole('button', { name: 'Nothing wrong' }).click();
  await expect(admin.getByText(/Spoke to Omar/)).toBeVisible();
});

test('a rejection shows its reason to the submitter', async ({ browser }) => {
  const employee = await as(browser, 'employee');
  const url = await submit(employee, 'To be rejected', 50);
  await decideWithCode(await as(browser, 'manager2'), 'manager2', url, 'Reject');
  await employee.goto(url);
  await expect(employee.getByText('Not this quarter')).toBeVisible();
});

test('tampering with the database is located exactly, and undone', async ({ browser }) => {
  const tamper = (what) => execFileSync('../scripts/tamper-demo.sh', [what]).toString();
  const admin = await as(browser, 'admin');
  const verify = () => admin.getByRole('button', { name: 'Verify integrity' }).click();
  try {
    const [, entry] = tamper('edit').match(/Entry (\d+)/);
    await verify();
    await expect(admin.getByText(`The audit chain is broken at entry ${entry}`)).toBeVisible();
  } finally {
    tamper('restore');
  }
  await verify();
  await expect(admin.getByText('The audit chain is intact')).toBeVisible();
});

test('a new person is created, forced to change password, and sets up an authenticator', async ({ browser }) => {
  const admin = await as(browser, 'admin');
  await admin.goto('/users');
  await admin.getByRole('button', { name: 'New person' }).click();
  const email = `new${Date.now()}@approvalchain.test`;
  for (const [label, value] of [['Name', 'New Person'], ['Email', email], ['Department', 'Finance'], ['Job title', 'Analyst']]) await admin.getByLabel(label, { exact: true }).fill(value);
  await admin.getByRole('button', { name: 'Create account' }).click();
  const temporary = await admin.locator('.hash-large code').textContent();

  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(temporary);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await page.getByLabel('Current password').fill(temporary);
  await page.getByLabel('New password').fill('Fresh-Password-1');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: 'Hello, New' })).toBeVisible();
  await page.goto('/account');
  await page.getByRole('button', { name: 'Set up' }).click();
  await page.getByLabel('Your password').fill('Fresh-Password-1');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByAltText(/QR code/)).toBeVisible();
});

test('the theme follows the system until someone chooses, and the choice survives a reload', async ({ browser }) => {
  const page = await as(browser, 'employee', { colorScheme: 'dark' });
  const brightness = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor.match(/\d+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0));
  expect(await brightness()).toBeLessThan(200);
  await page.getByRole('button', { name: 'Light theme' }).click();
  expect(await brightness()).toBeGreaterThan(600);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true');
  expect(await brightness()).toBeGreaterThan(600);
  await page.getByRole('button', { name: 'System theme' }).click();
  expect(await brightness()).toBeLessThan(200);
});

const SCREENS = {
  desktop: { viewport: { width: 1366, height: 860 } },
  'desktop in dark': { viewport: { width: 1366, height: 860 }, colorScheme: 'dark' },
  phone: { viewport: { width: 390, height: 844 } },
};
for (const [name, screen] of Object.entries(SCREENS)) {
  test(`every page on a ${name} fits the screen and passes the accessibility audit`, async ({ browser }) => {
    test.setTimeout(150_000);
    const check = async (page, where) => {
      await expect(page.locator('.skeleton, .spinner')).toHaveCount(0);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${where} overflows`).toBeLessThanOrEqual(0);
      const { violations } = await new AxeBuilder({ page }).exclude('iframe').analyze();
      expect.soft(violations.map((v) => `${where}: ${v.id} ${v.nodes[0].html}`)).toEqual([]);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${where}.png`, fullPage: true });
    };
    const visitor = await (await browser.newContext(screen)).newPage();
    for (const [where, url] of [['login', '/'], ['verify', '/verify'], ['authenticator', '/demo/authenticator']]) { await visitor.goto(url); await check(visitor, where); }

    const admin = await as(browser, 'admin', screen);
    for (const where of ['security', 'requests', 'audit', 'policies', 'users', 'delegations', 'account']) { await admin.goto(`/${where}`); await check(admin, where); }
    await admin.goto('/requests?status=approved');
    await admin.locator('.row-link').last().click();
    await expect(admin.getByText('Every check passes')).toBeVisible();
    await check(admin, 'request');
    await visitor.goto(await admin.getByRole('link', { name: 'Public verification page' }).getAttribute('href'));
    await expect(visitor.locator('.verdict')).toBeVisible();
    await check(visitor, 'verdict');

    const manager = await as(browser, 'manager', screen);
    for (const where of ['overview', 'requests/new', 'delegations']) { await manager.goto(`/${where}`); await check(manager, where.replace('/', '-')); }
    await manager.getByRole('button', { name: 'Delegate', exact: true }).click();
    await check(manager, 'delegate-dialog');
  });
}
