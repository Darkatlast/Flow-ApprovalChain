import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { requireUser, text } from '../http.js';
import { actorOf } from '../services/users.js';

export const newPassword = z.string().min(10, 'must be at least 10 characters').max(200);
const code = z.string().regex(/^\d{6}$/, 'must be six digits');
const PasskeyResponse = z.looseObject({ id: z.string().max(2000), response: z.looseObject({ clientDataJSON: z.string().max(10_000) }) });

export function accountRoutes(services) {
  const { users, sessions, mfa, audit, attempts } = services;
  const router = Router();
  const log = (req, action, details) => audit.append({ actor: actorOf(req.user), action, target: String(req.user._id), details, ip: req.ip });

  /** Changing how you prove who you are takes more than an open browser tab. */
  async function confirmPassword(req, password) {
    const key = `confirm:${req.user._id}`;
    if ((await attempts.count(key)) >= 5) throw new AppError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    if (!(await users.checkPassword(req.user, password))) {
      await attempts.fail(key);
      throw new AppError(403, 'wrong_password', 'That password is incorrect.');
    }
    await attempts.clear(key);
  }

  router.post('/password', requireUser(services, [], { allowStalePassword: true }), async (req, res) => {
    const { current, next } = z.object({ current: z.string().max(200), next: newPassword }).parse(req.body);
    await confirmPassword(req, current);
    if (current === next) throw new AppError(400, 'same_password', 'Choose a password you are not already using.');
    await users.setPassword(req.user, next);
    await sessions.endAll(req.user, { exceptToken: req.sessionToken });
    await log(req, 'account.password_changed');
    res.json({ ok: true });
  });

  router.use(requireUser(services));

  router.post('/totp/setup', async (req, res) => {
    await confirmPassword(req, z.object({ password: z.string().max(200) }).parse(req.body).password);
    res.json(await mfa.setupTotp(req.user));
  });

  router.post('/totp/confirm', async (req, res) => {
    await mfa.confirmTotp(req.user, z.object({ code }).parse(req.body).code);
    await log(req, 'account.authenticator_added');
    res.json({ ok: true });
  });

  router.post('/passkeys/options', async (req, res) => {
    await confirmPassword(req, z.object({ password: z.string().max(200) }).parse(req.body).password);
    res.json(await mfa.passkeyRegistrationOptions(req.user));
  });

  router.post('/passkeys', async (req, res) => {
    const { response, name } = z.object({ response: PasskeyResponse, name: text(60) }).parse(req.body);
    await mfa.registerPasskey(req.user, response, name);
    await log(req, 'account.passkey_added', { name });
    res.status(201).json({ ok: true });
  });

  router.delete('/passkeys/:passkeyId', async (req, res) => {
    const removed = await users.collection.updateOne({ _id: req.user._id }, { $pull: { passkeys: { id: req.params.passkeyId } } });
    if (!removed.modifiedCount) throw new AppError(404, 'not_found', 'Passkey not found.');
    await log(req, 'account.passkey_removed');
    res.json({ ok: true });
  });

  return router;
}
