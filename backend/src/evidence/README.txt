EVIDENCE PACK

This folder proves who decided this request, when, from where, and about which exact document.

Check it:      bash verify.sh        (Linux, macOS or WSL; needs OpenSSL 3)
Read it:       certificate.pdf

document/              the document exactly as it was submitted
request.json           the request details; its SHA-256 is the "content hash" every approver signed
decisions/step-N/
  payload.json         the exact text the approver signed
  signature.sig        RSA signature over payload.json (PKCS#1 v1.5, SHA-256)
  certificate.crt      the approver's signing certificate
  timestamp.tsr        RFC 3161 timestamp over signature.sig
audit/events.json      audit trail entries about this request
audit/seal.*           signed and timestamped seal over the audit chain at the time the request finished
trust/                 the two root certificates and the platform certificate
MANIFEST.sha256        checksum of every file

The manifest only detects accidents. The signatures and timestamps are what cannot be forged, provided
the two root certificates are the real ones: compare their fingerprints with the public verification page.
