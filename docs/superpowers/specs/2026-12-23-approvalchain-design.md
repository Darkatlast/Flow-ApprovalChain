# Flow ApprovalChain: design

Status: approved 2026-12-23. Source: `Flow_ApprovalChain.jpeg` (programme brief 09/14).

## Intent
A security-first approval platform. A request climbs a chain (employee, manager, finance, director); each
approver re-authenticates, each decision is signed and timestamped, and the history can be checked by someone
who does not trust us. Audience: the week 4 internship review, where a reviewer switches between the people in the chain.

## Goals
1. All eight workflow steps in the brief really happen; none is mocked.
2. A reviewer can run it with one command, offline, and see a self-approval blocked and tampering detected.
3. Clean, professional UI.

## Non-goals (this version)
SAML; bundled Wazuh/ELK (does not fit in 6 GB RAM; logs are ready for them); qualified/legal e-signatures; email.

## Anti-goals
Decorative security: a badge that says "verified" without a check behind it. An admin who can quietly approve things.

## Approaches considered
- **One API + separate timestamp service, Docker Compose (chosen).** Timestamp key lives apart from the app. Small enough to explain.
- **Microservices per step.** Closer to a product at scale, but heavy for one machine and adds nothing to show.
- **Next.js monolith.** Fewer parts, but departs from the brief's React + Express stack.

## Behaviour
**Accounts.** `admin@gmail.com` / `Admin@123` manages users, policies, alerts and audit; can never approve.
Demo employee, two managers, finance and director share that password. Accounts have one role and one department.

**Policies.** Match on category, department and amount range; highest priority wins; the matched chain is copied onto the
request so later edits cannot change it. Submission is refused if a step has no eligible approver.

**Separation of duties (always on).** Submitter never approves. Nobody acts on two steps of one request. Both rules apply
to the delegate *and* the person they act for. Admins never approve. Department-scoped steps need a matching department.

**Deciding.** Open document -> choose approve/reject -> TOTP code or passkey -> 2-minute single-use signed token bound to
person, request, step, decision and content hash -> policy re-checked -> RSA-2048/SHA-256 signature with the
approver's certificate -> RFC 3161 timestamp over the signature -> audit event. No timestamp, no decision.

**Delegation.** Approver to approver, dated, revocable, no re-delegation.

**Audit.** SHA-256 hash chain in a separate database where the app's account can only find and insert. When a request
finishes, the chain head is signed and timestamped (a seal), so rebuilding the whole chain is also detectable.

**Insider risk.** Signals per decision: off-hours, very fast, document not opened, new IP, burst, unusual amount,
recent credential reset, repeated MFA failures; plus blocked separation-of-duties attempts and amounts just under a
policy threshold. Score 0-100: low < 25 <= medium < 60 <= high. Admin reviews alerts with a note.

**Evidence.** ZIP: document, PDF certificate, signed payloads, signatures, certificates, timestamps, audit extract, and a
`verify.sh` using only OpenSSL. Public page by unguessable link: people, roles, times, hashes and live checks; never the
document, amount, description or IP addresses. A visitor can compare a file locally; it is not uploaded.

**Sign-in.** Password with lockout; optional OIDC, matched to existing accounts by verified email.

**Demo mode.** Seeds accounts and sample requests and serves a clearly labelled "demo authenticator" page so a reviewer
needs no phone. With `DEMO_MODE=false` it does not exist and the published admin password is refused.

## Look
Navy and teal from the brief. Sidebar app, generous white space, one signature element: the approval chain drawn as links
that seal as they are signed. Works on phones; keyboard accessible.

## Builder's calls
Port 8088, bound to localhost (known demo passwords must not be exposed to the LAN). MongoDB documents hold uploads
(10 MB cap; PDF, PNG, JPEG, TXT). Opaque server-side sessions rather than JWTs, so they can be revoked.
