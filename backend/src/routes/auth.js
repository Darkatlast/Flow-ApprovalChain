import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';
import { SESSION_COOKIE, requireUser } from '../http.js';
import { actorOf, publicUser } from '../services/users.js';

const Login = z.object({ email: z.string().trim().max(200), password: z.string().max(200) });
const MAX_PER_ADDRESS = 5;
const MAX_PER_ACCOUNT = 50; // slows a distributed guess without letting one stranger lock everyone out

export const cookieOptions = (config) => ({ httpOnly: true, sameSite: 'strict', secure: config.secureCookies, path: '/' });

export async function startSession({ config, sessions, audit }, req, res, user, method) {
  const { token, expiresAt } = await sessions.create(user, { ip: req.ip, userAgent: req.get('user-agent') });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), expires: expiresAt });
  await audit.append({ actor: actorOf(user), action: 'auth.signed_in', target: String(user._id), details: { method }, ip: req.ip });
}

export function authRoutes(services) {
  const { config, users, sessions, attempts, audit } = services;
  const router = Router();

  router.post('/login', async (req, res) => {
    const { email, password } = Login.parse(req.body);
    const account = `login:${email.toLowerCase()}`;
    const address = `${account}|${req.ip}`;
    if ((await attempts.count(address)) >= MAX_PER_ADDRESS || (await attempts.count(account)) >= MAX_PER_ACCOUNT) {
      throw new AppError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    }
    const user = await users.byEmail(email);
    const correct = await users.checkPassword(user, password);
    if (!correct || !user.active) {
      await Promise.all([attempts.fail(address), attempts.fail(account)]);
      await audit.append({ action: 'auth.sign_in_failed', target: user ? String(user._id) : null, details: { email }, ip: req.ip });
      throw new AppError(401, 'bad_credentials', 'Email or password is incorrect.');
    }
    await attempts.clear(address);
    await startSession(services, req, res, user, 'password');
    res.json(publicUser(user));
  });

  const signedIn = requireUser(services, [], { allowStalePassword: true });

  router.get('/me', signedIn, (req, res) => res.json(publicUser(req.user)));

  router.post('/logout', signedIn, async (req, res) => {
    await sessions.end(req.sessionToken);
    res.clearCookie(SESSION_COOKIE, cookieOptions(config));
    await audit.append({ actor: actorOf(req.user), action: 'auth.signed_out', target: String(req.user._id), ip: req.ip });
    res.json({ ok: true });
  });

  return router;
}
