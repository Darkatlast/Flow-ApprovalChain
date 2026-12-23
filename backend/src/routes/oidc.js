import { Router } from 'express';
import * as oidc from 'openid-client';
import { readCookie } from '../http.js';
import { cookieOptions, startSession } from './auth.js';

const FLOW_COOKIE = 'approvalchain_oidc';
const FLOW_MS = 10 * 60_000;

/** OpenID Connect sign-in: authorization code with PKCE. It never creates accounts, only matches existing ones. */
export function oidcRoutes(services) {
  const { config, users, audit, db } = services;
  const flows = db.main.collection('challenges');
  const redirectUri = `${config.publicUrl}/api/auth/oidc/callback`;
  // Lax, not Strict: the browser arrives here from the identity provider's site.
  const flowCookie = { ...cookieOptions(config), sameSite: 'lax', path: '/api/auth/oidc' };
  const router = Router();

  let client;
  const discover = async () => {
    const options = config.oidc.allowInsecure ? { execute: [oidc.allowInsecureRequests] } : undefined;
    client ??= await oidc.discovery(new URL(config.oidc.issuer), config.oidc.clientId, config.oidc.clientSecret, undefined, options);
    return client;
  };

  router.get('/start', async (_req, res) => {
    const provider = await discover();
    const [state, nonce, verifier] = [oidc.randomState(), oidc.randomNonce(), oidc.randomPKCECodeVerifier()];
    await flows.insertOne({ _id: state, purpose: 'oidc', nonce, verifier, expiresAt: new Date(Date.now() + FLOW_MS) });
    res.cookie(FLOW_COOKIE, state, { ...flowCookie, maxAge: FLOW_MS });
    res.redirect(oidc.buildAuthorizationUrl(provider, {
      redirect_uri: redirectUri, scope: 'openid email', state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    }).href);
  });

  router.get('/callback', async (req, res) => {
    const state = readCookie(req, FLOW_COOKIE);
    res.clearCookie(FLOW_COOKIE, flowCookie);
    try {
      const flow = state && (await flows.findOneAndDelete({ _id: state, purpose: 'oidc', expiresAt: { $gt: new Date() } }));
      if (!flow) throw new Error('this browser did not start the sign-in');
      const tokens = await oidc.authorizationCodeGrant(await discover(), new URL(req.originalUrl, config.publicUrl), {
        expectedState: state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true,
      });
      const { email, email_verified: verified } = tokens.claims();
      if (!email || verified !== true) throw new Error('the provider did not vouch for the email address');
      const user = await users.byEmail(email);
      if (!user?.active) throw new Error('no active account has this email address');
      await startSession(services, req, res, user, 'oidc');
      res.redirect('/');
    } catch (error) {
      await audit.append({ action: 'auth.sign_in_failed', details: { method: 'oidc', reason: error.message }, ip: req.ip });
      res.redirect('/login?error=sso');
    }
  });
  return router;
}
