import { Router } from 'express';
import { DEMO_PASSWORD } from '../seed.js';
import { currentStep, totp } from '../services/mfa.js';
import { ownerOf } from '../services/users.js';

/** Mounted only when DEMO_MODE=true. Stands in for the phones of the sample people. */
export function demoRoutes({ users, vault }) {
  const router = Router();

  router.get('/accounts', async (_req, res) => {
    const people = await users.list({ demo: true, active: true });
    res.json({ password: DEMO_PASSWORD, people: people.map(({ name, email, role, title }) => ({ name, email, role, title })) });
  });

  router.get('/authenticator', async (_req, res) => {
    const now = currentStep();
    // Anyone who enrols their own phone drops out of this list: `demo` is set only on the seeded secret.
    const people = (await users.list({ 'totp.demo': true, active: true })).map((user) => {
      const step = Math.max(now, user.totp.lastStep + 1); // a used code is dead, so move on to the next one
      return {
        name: user.name, email: user.email, role: user.role, title: user.title,
        code: step <= now + 1 ? totp(vault.open(user.totp.secretEnc, ownerOf(user)), step) : null,
      };
    });
    res.json({ people, secondsLeft: 30 - (Math.floor(Date.now() / 1000) % 30) });
  });
  return router;
}
