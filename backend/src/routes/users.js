import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { checkId, requireUser, text } from '../http.js';
import { randomToken } from '../lib/crypto.js';
import { ROLES, actorOf, publicUser } from '../services/users.js';

const Person = z.object({
  name: text(80), email: z.email().max(200), role: z.enum(ROLES), department: text(60), title: text(80),
});
const Changes = Person.omit({ email: true }).extend({ active: z.boolean() }).partial();

export function userRoutes(services) {
  const { users, sessions, audit } = services;
  const router = Router();
  router.use(requireUser(services, ['admin']));
  router.param('id', checkId);
  const log = (req, action, target, details) => audit.append({ actor: actorOf(req.user), action, target, details, ip: req.ip });

  router.get('/', async (_req, res) => res.json({ users: (await users.list()).map(publicUser) }));

  router.post('/', async (req, res) => {
    const person = Person.parse(req.body);
    const temporaryPassword = randomToken(12);
    const user = await users.create({ ...person, password: temporaryPassword, mustChangePassword: true, credentialResetAt: new Date() });
    await log(req, 'user.created', String(user._id), person);
    res.status(201).json({ user: publicUser(user), temporaryPassword });
  });

  router.patch('/:id', async (req, res) => {
    const changes = Changes.parse(req.body);
    const self = req.params.id === String(req.user._id);
    if (self && (changes.active === false || (changes.role && changes.role !== 'admin'))) {
      throw new AppError(400, 'own_account', 'You cannot remove your own access.');
    }
    const user = await users.update(req.params.id, changes);
    if (changes.active === false) await sessions.endAll(user);
    await log(req, 'user.updated', req.params.id, { name: user.name, changes });
    res.json(publicUser(user));
  });

  /** Resets are how an insider with admin rights would take over an approver, so they feed the risk score. */
  router.post('/:id/reset-password', async (req, res) => {
    const user = await users.update(req.params.id, { credentialResetAt: new Date() });
    const temporaryPassword = randomToken(12);
    await users.setPassword(user, temporaryPassword, { mustChange: true });
    await sessions.endAll(user);
    await log(req, 'user.password_reset', req.params.id, { name: user.name });
    res.json({ temporaryPassword });
  });

  router.post('/:id/reset-mfa', async (req, res) => {
    const user = await users.update(req.params.id, { totp: null, pendingTotp: null, passkeys: [], credentialResetAt: new Date() });
    await sessions.endAll(user);
    await log(req, 'user.mfa_reset', req.params.id, { name: user.name });
    res.json({ ok: true });
  });

  return router;
}
