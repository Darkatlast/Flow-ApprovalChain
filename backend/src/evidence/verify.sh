#!/usr/bin/env bash
# Checks this evidence pack using only OpenSSL and standard tools.
# It never contacts ApprovalChain, so you do not have to trust it.
set -u
cd "$(dirname "$0")" || exit 2
failures=0

check() { # check "what is being checked" command...
  local label=$1; shift
  if "$@" >/dev/null 2>&1; then printf '  ok      %s\n' "$label"; else printf '  FAILED  %s\n' "$label"; failures=$((failures + 1)); fi
}
digest() { openssl dgst -sha256 -r "$1" | cut -d' ' -f1; }
signature_ok() { # certificate, signature, signed file
  openssl dgst -sha256 -verify <(openssl x509 -in "$1" -pubkey -noout) -signature "$2" "$3"
}
follows() { # step directory, its number, hash of the previous signature
  [ "$1" = "decisions/step-$2/" ] && grep -qE "\"step\":$2[,}]" "$1/payload.json" && grep -qF "\"previousSignatureSha256\":$3" "$1/payload.json"
}
timestamp_ok() { openssl ts -verify -data "$1" -in "$2" -CAfile trust/timestamp-ca.crt; }

echo "Files"
check "every file matches the manifest" sha256sum --check --strict MANIFEST.sha256

document_hash=$(digest document/*)
request_hash=$(digest request.json)
check "request.json refers to the enclosed document" grep -qF "\"sha256\":\"$document_hash\"" request.json

chain_length=$(grep -o '"sameDepartment":' request.json | wc -l)
approved=0 rejected=0 number=0 previous=null
for step in decisions/step-*/; do
  number=$((number + 1))
  echo
  echo "$step  $(openssl x509 -in "$step/certificate.crt" -noout -subject -nameopt multiline,utf8 | sed -n 's/ *commonName *= //p')"
  # Certificates are judged as of the signing time, which the timestamp proves, so expiry since then is not a failure.
  decision=$(grep -oE '"decision":"(approve|reject)"' "$step/payload.json" | cut -d'"' -f4)
  case $decision in approve) approved=$((approved + 1)) ;; reject) rejected=$((rejected + 1)) ;; esac
  echo "          decision: ${decision:-unreadable}"
  check "this is step $number, and it follows the step before it" follows "$step" "$number" "$previous"
  previous="\"$(digest "$step/signature.sig")\""
  check "signing certificate was issued by the signing CA" openssl verify -no_check_time -CAfile trust/signing-ca.crt "$step/certificate.crt"
  check "signature matches the signed decision" signature_ok "$step/certificate.crt" "$step/signature.sig" "$step/payload.json"
  check "decision is about this document" grep -qF "\"documentSha256\":\"$document_hash\"" "$step/payload.json"
  check "decision is about these request details" grep -qF "\"contentHash\":\"$request_hash\"" "$step/payload.json"
  check "trusted timestamp covers the signature" timestamp_ok "$step/signature.sig" "$step/timestamp.tsr"
  echo "          time: $(openssl ts -reply -in "$step/timestamp.tsr" -text 2>/dev/null | sed -n 's/^Time stamp: //p')"
done

if [ -f audit/seal.json ]; then
  echo
  echo "Audit seal"
  check "platform certificate was issued by the signing CA" openssl verify -no_check_time -CAfile trust/signing-ca.crt trust/platform.crt
  check "seal signature is genuine" signature_ok trust/platform.crt audit/seal.sig audit/seal.json
  check "trusted timestamp covers the seal" timestamp_ok audit/seal.sig audit/seal.tsr
fi

echo
if [ "$rejected" -gt 0 ]; then echo "OUTCOME: rejected"
elif [ "$approved" -gt 0 ] && [ "$approved" -eq "$chain_length" ]; then echo "OUTCOME: approved, $approved of $chain_length steps"
else echo "OUTCOME: incomplete, only $approved of $chain_length steps are here"; failures=$((failures + 1)); fi
if [ "$failures" -eq 0 ]; then echo "RESULT: all checks passed"; else echo "RESULT: $failures check(s) FAILED"; exit 1; fi
echo
echo "Last step, by eye: these fingerprints should match the ones on the public verification page."
for ca in trust/signing-ca.crt trust/timestamp-ca.crt; do openssl x509 -in "$ca" -noout -fingerprint -sha256 | sed "s|^|  $ca  |"; done
