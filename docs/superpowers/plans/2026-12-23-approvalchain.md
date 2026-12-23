# Flow ApprovalChain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax for tracking.

**Goal:** Build the tamper-proof approval platform in the spec, runnable with one command.
**Architecture:** React SPA behind Caddy; Express API with small services; MongoDB with a find/insert-only audit database; separate RFC 3161 timestamp service around OpenSSL.
**Tech Stack:** Node 24, Express 5, MongoDB driver, zod, node-forge, @simplewebauthn, openid-client, pdfkit, archiver, Vitest, React 19, Vite, Docker Compose.
**Spec:** `docs/superpowers/specs/2026-12-23-approvalchain-design.md`

## Global Constraints
- Admin login `admin@gmail.com` / `Admin@123` (demo mode only).
- Web on `127.0.0.1:8088`. No runtime internet dependency.
- Audit account: find + insert only. Every state change writes an audit event.
- Secrets at rest: AES-256-GCM under `MASTER_KEY`. Passwords: scrypt.
- Tests run against real MongoDB with the same restricted account as production, and a real timestamp service.

## Review Focus
1. Two people (or one double-click) decide the same step at once: exactly one decision is recorded. (Task 6)
2. Timestamp service down: 503, nothing recorded, step still open. (Task 6)
3. Policy edited or approver deactivated mid-request: chain unchanged; deactivated user refused. (Tasks 5, 6)
4. File whose content does not match its extension, empty, or over 10 MB: clear refusal. (Task 6)
5. Concurrent audit writes: no gap or fork in the chain. (Task 3)

## Tasks

### Task 1: Foundation
**Files:** `backend/src/{config,db}.js`, `backend/src/lib/{crypto,keystore}.js`, `infra/mongo-init.js`, `docker-compose.test.yml`, `backend/test/{helpers,crypto.test}.js`
**Produces:** `canonicalJson(v)`, `sha256(v)`, `seal(text, aad)/open(blob, aad)`, `hashPassword/verifyPassword`, `Keystore.issue(subject) -> {certPem, privEnc}`, `sign(privEnc, aad, data)`, `verifySignature(certPem, data, sigB64)`, `connect(config) -> {main, audit, close}`
- [ ] Failing tests: canonical JSON ignores key order; envelope fails on wrong AAD or a flipped byte; issued cert chains to CA; audit account gets an authorization error on update and delete.
- [ ] Implement; tests pass; commit.

### Task 2: Timestamping
**Files:** `tsa/{server.js,Dockerfile}`, `backend/src/lib/tsa.js`, `backend/test/tsa.test.js`
**Produces:** `createTsa(dir) -> {app, caFile}`, `TsaClient.stamp(hex) -> {token, time, serial}`, `TsaClient.verify(hex, token) -> {ok, time}`
- [ ] Failing tests: stamp then verify ok; other digest fails; token from another authority fails; unreachable service throws `TsaUnavailable`.
- [ ] Implement; pass; commit.

### Task 3: Audit chain
**Files:** `backend/src/services/audit.js`, `backend/test/audit.test.js`
**Produces:** `Audit.append({actor, action, target, details, ip})`, `Audit.sealHead(reason)`, `Audit.verify() -> {ok, events, seals, brokenAt, reason}`
- [ ] Failing tests: 50 concurrent appends give 50 linked events; edited, deleted and truncated events are located; fully recomputed chain is caught by the seal.
- [ ] Implement; pass; commit.

### Task 4: Sign-in, users, MFA
**Files:** `backend/src/services/{sessions,mfa,tokens}.js`, `backend/src/routes/{auth,users,account,stepup}.js`, `backend/src/app.js`, tests
**Produces:** `createApp(deps)`, `requireUser(...roles)`, `totp(secret, step)`, `Mfa.verifyTotp(user, code)`, `Tokens.issue({...}) / consume(token, expected)`
- [ ] Failing tests: RFC 6238 vectors; code cannot be reused; lockout after 5 failures; mutation without CSRF header refused; non-admin refused on admin routes; token is single-use, expires, and is bound to person, step and decision.
- [ ] Implement; pass; commit.

### Task 5: Policy engine and delegation
**Files:** `backend/src/services/{policy,delegations}.js`, `backend/src/routes/{policies,delegations}.js`, tests
**Produces:** `matchPolicy(policies, attrs)`, `evaluate({user, request, delegations, principals}) -> {allowed, code, reason, onBehalfOf}`
- [ ] Failing table tests, one per rule in the spec, including delegate-of-submitter and deactivated user.
- [ ] Implement; pass; commit.

### Task 6: Requests and decisions
**Files:** `backend/src/services/requests.js`, `backend/src/routes/requests.js`, `backend/test/flow.test.js`
**Produces:** `Requests.submit`, `Requests.decide`, `Requests.verify(id) -> {ok, checks[]}`
- [ ] Failing tests: full three-step approval; rejection stops the chain; self-approval 403 and alert; Review Focus 1-4.
- [ ] Implement; pass; commit.

### Task 7: Insider risk
**Files:** `backend/src/services/risk.js`, `backend/src/routes/security.js`, tests
**Produces:** `scoreDecision(ctx) -> {score, level, signals[]}` (pure), `Risk.record`, overview endpoint
- [ ] Failing table tests, one per signal and one per level boundary; implement; pass; commit.

### Task 8: Evidence and public verification
**Files:** `backend/src/services/evidence.js`, `backend/src/routes/verify.js`, tests
- [ ] Failing tests: pack's `verify.sh` exits 0 and exits non-zero after a byte changes; public response has no amount, description, email or IP.
- [ ] Implement; pass; commit.

### Task 9: OIDC
**Files:** `backend/src/routes/oidc.js`, `backend/test/oidc.test.js` (in-process identity provider)
- [ ] Failing tests: verified known email signs in; unknown or unverified refused; wrong state refused. Implement; pass; commit.

### Task 10: Demo data and packaging
**Files:** `backend/src/seed.js`, `backend/src/routes/demo.js`, Dockerfiles, `docker-compose.yml`, `start.sh`, `.env.example`, `scripts/tamper-demo.sh`
- [ ] Failing tests: demo routes 404 when demo mode is off; config refuses `Admin@123` when demo mode is off. Implement; `./start.sh` gives a healthy stack; commit.

### Task 11: Frontend
**Files:** `frontend/src/{api,auth,ui,styles}`, `frontend/src/pages/*`
Pages: Login, Overview, Requests, New request, Request detail with step-up dialog, Delegations, Account, Security, Audit, Policies, Users, public Verify, Demo authenticator.
- [ ] Build; drive the whole flow in a real browser at desktop and phone widths; fix what looks wrong; commit.

### Task 12: Security checks and README
- [ ] `npm audit`, ZAP baseline against the running stack, tamper demo, README with screenshots, threat model, SIEM config; commit.
