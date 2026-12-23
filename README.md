# Flow ApprovalChain

![Flow ApprovalChain: every decision is signed, self-approval is blocked, any change is detected. Shown with the administrator's security page.](docs/banner.png)

Tamper-proof approvals and e-signatures.

A request climbs a chain of approvers. Each approver proves who they are again for each decision, each decision is signed and timestamped, and every action lands in a hash-chained audit trail. Anyone holding the certificate can check an approval without an account, and without trusting this application.

![A request waiting for a manager's decision](docs/screenshots/request.png)

---

## Quick start

**Requirements:** Docker with Docker Compose, OpenSSL and about 2 GB of free RAM. The first start needs internet access. After that, `docker compose up -d` works offline.

```bash
./start.sh
```

Open <http://localhost:8088>. The first run creates `.env` with random secrets and loads sample data.

| Person | Email | Role |
|--------|-------|------|
| Platform Admin | `admin@gmail.com` | Administrator |
| Sara Ahmed | `employee@approvalchain.test` | Employee |
| Omar Siddiqui | `manager@approvalchain.test` | Manager |
| Hina Tariq | `manager2@approvalchain.test` | Manager |
| Bilal Khan | `finance@approvalchain.test` | Finance |
| Nadia Hussain | `director@approvalchain.test` | Director |

Everyone's password is `Admin@123`. The sign-in page lists these accounts; click one to sign in.

Approvals need a six-digit code. In demo mode you get it from the **Demo authenticator** link in the sidebar, which stands in for each person's phone.

```bash
docker compose down        # stop, keep the data
docker compose down -v     # stop and delete everything
```

## Demo walkthrough

1. **Approve something.** Sign in as Omar, open *Replacement laptops for the field team*, read the document and choose **Approve**. Copy Omar's code from the demo authenticator.
2. **Try to break separation of duties.** Still as Omar, open Omar's own request, *Log monitoring subscription*, and choose **Try anyway**. The server refuses.
3. **See the alert.** Sign in as the administrator. The blocked attempt is on the **Security** page.
4. **Tamper with the database.** Run `scripts/tamper-demo.sh edit`, which uses the database root password to change an old audit entry. Press **Verify integrity**: the page names the exact entry. Undo it with `scripts/tamper-demo.sh restore`.
5. **Check an approval from outside.** Open *Endpoint protection licences*, then **Public verification page**. Compare a file there: changing one byte is enough to fail.
6. **Check it with OpenSSL only.** Choose **Download evidence pack**, unzip it into an empty folder and run `bash verify.sh`.

![The security page](docs/screenshots/security.png)

The interface has light and dark themes. It follows your system until you choose one with the switch in the sidebar.

![The security page in the dark theme](docs/screenshots/security-dark.png)

---

## How the brief is covered

| Step in the brief | What happens | Code |
|---|---|---|
| 1. Request submitted and hashed | SHA-256 of the document, and of every detail of the request | `services/requests.js` |
| 2. Policy engine checks separation of duties | Pure functions with no database access, run again at every step | `services/policy.js` |
| 3. Approver authenticated | Passkey (WebAuthn) or authenticator code (TOTP) for each decision | `services/mfa.js` |
| 4. Single-use signed token | Valid for two minutes; bound to person, request, step, decision and content hash | `services/tokens.js` |
| 5. Decision recorded, delegation checked | A delegate signs as themselves, and both names are recorded | `services/delegations.js` |
| 6. E-signature and timestamp | RSA-2048 with SHA-256, plus an RFC 3161 timestamp from a separate service | `lib/keystore.js`, `tsa/` |
| 7. Audit chain sealed, anomalies scored | Signed, timestamped seals over the hash chain; 14 risk signals | `services/audit.js`, `services/risk.js` |
| 8. Evidence pack and verification page | ZIP with a PDF certificate and an offline verifier; public page by private link | `services/evidence.js` |

Paths are under `backend/src/`, except `tsa/`.

### Rules that cannot be switched off

- Nobody decides their own request.
- Nobody acts on two steps of one request.
- Both rules also apply to the person a delegate stands in for.
- Administrators can never approve or submit requests.
- If the timestamp service is down, nothing is signed.

## Architecture

```
Browser ──► Caddy (localhost:8088) ──┬──► React app (static files)
                                     └──► /api ──► Express API ──┬──► MongoDB  approvalchain        working data
                                                                 ├──► MongoDB  approvalchain_audit  find and insert only
                                                                 ├──► Timestamp service (own key, RFC 3161)
                                                                 └──► audit.log (JSON) ──► Wazuh or ELK
```

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite |
| API | Node.js 24, Express 5 |
| Database | MongoDB 8 |
| Cryptography | Node crypto, node-forge (certificates), OpenSSL (timestamps) |
| Sign-in | Password with lockout, optional OpenID Connect |
| Deployment | Docker Compose, Caddy |

## Security design

| Threat | Defence |
|---|---|
| Someone edits an audit entry | Each entry includes the hash of the previous one, so verification stops at the changed entry |
| Someone rebuilds the whole chain | Signed and timestamped seals no longer match it |
| Someone marks a request approved in the database | The status is recomputed from the signed decisions |
| The API is taken over | Its database account cannot change or delete audit entries |
| A stolen session tries to approve | Each decision needs a fresh passkey or code |
| A token is stolen or replayed | It works once, for one decision on one version of the request |
| The database leaks | Signing keys and authenticator secrets are encrypted with AES-256-GCM; passwords use scrypt; only hashes of session tokens are stored |
| Cross-site requests | `SameSite=Strict` cookies, a required custom header and a strict content security policy |
| A malicious upload | Type is decided from the content; documents open under their own restrictive policy |

### Known limits

- **Root on the database plus all seals.** An attacker who deletes every seal and rebuilds the entire chain is not caught by the application itself. Copies outside it catch this: the log sent to your SIEM and any evidence pack already exported.
- **The server holds the signing keys.** They are encrypted, but whoever controls the API and `MASTER_KEY` can sign as anyone.
- **Administrators can create accounts,** including approvers. Decisions made within 24 hours of a new account or a reset are flagged, and all of it is logged, but administrators also review the alerts. Send the log to someone else.
- **Administrators sign in without a second factor.**
- **Signatures are not legally qualified.** The certificate authorities are internal ones.
- **SAML is not included.** OpenID Connect is.
- **The PDF certificate** uses built-in fonts, which cover Latin scripts only.

## Real use

1. Start on an empty database. The application refuses to start on demo data with demo mode off.
2. In `.env`, set `DEMO_MODE=false`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12 characters or more) and `PUBLIC_URL`.
3. Put HTTPS in front. Passkeys need HTTPS or `localhost`, and they are tied to the host name in `PUBLIC_URL`.
4. Back up the database and `MASTER_KEY` separately. Without the key nobody can sign.
5. Optional: set `TSA_URL` and `TSA_CA_FILE` to use an outside timestamp authority, and the `OIDC_*` settings for single sign-on.

`.env.example` explains every setting.

## Monitoring

Every audit entry is also written as one line of JSON, in Elastic Common Schema, to the `audit-log` volume. Ready-made configuration is in `docs/integrations/`:

- `wazuh/`: log collection and alert rules
- `filebeat/`: shipping to Elasticsearch

Both were checked against real audit entries, with Filebeat 9.2.0 and Wazuh 4.14.1. Neither product is bundled, because they need far more memory than this project.

## Tests

```bash
# API: needs a throwaway database
docker compose -f docker-compose.test.yml up -d --wait
cd backend && npm ci && npx vitest run

# Browser: needs a running demo and Chromium (set CHROMIUM if it is not /usr/bin/chromium)
cd e2e && npm ci && npx playwright test
```

- **134 API tests** include attacks on the stored data using the database root account.
- **10 browser tests** cover the full chain, a passkey approval and tampering, and run an axe accessibility check on every page: desktop in both themes, and phone.
- **Browser tests add data.** Run `docker compose down -v && ./start.sh` afterwards for a clean demo.

Scan the running demo with OWASP ZAP:

```bash
docker run --rm --network host ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://localhost:8088 -j
```

The last baseline scan (23 December 2026) reported 0 failures and 7 informational warnings. A baseline scan is passive. Burp Suite testing and a Snyk scan have not been done.

## Project structure

```
backend/     Express API, policy engine, signing, audit chain, tests
frontend/    React app and the Caddy configuration
tsa/         RFC 3161 timestamp service
infra/       Database accounts and permissions
e2e/         Browser tests
scripts/     Tampering demo
docs/        Design, SIEM configuration, screenshots
```
