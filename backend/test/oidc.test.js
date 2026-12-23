import express from 'express';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { listen } from './helpers.js';
import { createWorld } from './world.js';

let w, idp, claims;

/** A minimal identity provider that signs in whoever `claims` says. */
async function startProvider() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const app = express();
  const codes = new Map();
  let issuer;
  app.get('/.well-known/openid-configuration', (_req, res) => res.json({
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
    code_challenge_methods_supported: ['S256'],
  }));
  app.get('/jwks', async (_req, res) => res.json({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256', use: 'sig' }] }));
  app.get('/authorize', (req, res) => {
    codes.set('the-code', req.query.nonce);
    const back = new URL(req.query.redirect_uri);
    back.searchParams.set('code', 'the-code');
    back.searchParams.set('state', req.query.state);
    res.redirect(back.href);
  });
  app.post('/token', async (_req, res) => {
    const idToken = await new SignJWT({ ...claims, nonce: codes.get('the-code') })
      .setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer(issuer).setAudience('approvalchain').setSubject('abc').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    res.json({ access_token: 'x', token_type: 'Bearer', id_token: idToken });
  });
  const http = await listen(app);
  issuer = http.url;
  return http;
}

beforeAll(async () => {
  idp = await startProvider();
  w = await createWorld({ OIDC_ISSUER: idp.url, OIDC_CLIENT_ID: 'approvalchain', OIDC_CLIENT_SECRET: 's', OIDC_ALLOW_INSECURE: 'true' });
});
afterAll(async () => { await w.close(); await idp.close(); });

async function signIn(client, tamper = (path) => path) {
  const start = await client.get('/api/auth/oidc/start');
  expect(start.status).toBe(302);
  const provider = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(provider.headers.get('location'));
  return client.get(tamper(back.pathname + back.search));
}

test('a verified email signs in to the matching account', async () => {
  claims = { email: 'nadia@example.test', email_verified: true };
  const c = w.anonymous();
  expect((await signIn(c)).headers.get('location')).toBe('/');
  expect((await c.get('/api/auth/me')).body.name).toBe('Nadia Hussain');
});

test.each([
  ['an unverified email', { email: 'nadia@example.test', email_verified: false }],
  ['an email with no account', { email: 'stranger@example.test', email_verified: true }],
])('%s is refused', async (_name, who) => {
  claims = who;
  const c = w.anonymous();
  expect((await signIn(c)).headers.get('location')).toBe('/login?error=sso');
  expect((await c.get('/api/auth/me')).status).toBe(401);
});

test('a response this browser did not ask for is refused', async () => {
  claims = { email: 'nadia@example.test', email_verified: true };
  const c = w.anonymous();
  const response = await signIn(c, (path) => { c.cookies.delete('approvalchain_oidc'); return path; });
  expect(response.headers.get('location')).toBe('/login?error=sso');
  expect((await c.get('/api/auth/me')).status).toBe(401);
});
