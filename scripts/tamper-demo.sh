#!/usr/bin/env bash
# Plays an attacker who has full control of the database, then puts everything back.
#   scripts/tamper-demo.sh edit      change who appears in an old audit entry
#   scripts/tamper-demo.sh restore   undo it
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$(sed -n 's/^DEMO_MODE=//p' .env)" = true ] || { echo "Refusing to run: DEMO_MODE is not true in .env" >&2; exit 1; }
case "${1:-}" in
  edit) script='
    const e = audit.events.findOne({ action: "request.step_approved" });
    if (main.tamper_backup.countDocuments() > 0) { print("Already tampered with. Run: scripts/tamper-demo.sh restore"); quit(); }
    main.tamper_backup.insertOne(e);
    audit.events.updateOne({ _id: e._id }, { $set: { "actor.name": "Somebody Else" } });
    print(`Entry ${e.seq}: changed the approver from "${e.actor.name}" to "Somebody Else".`);
    print("Now press Verify integrity on the Security page.");' ;;
  restore) script='
    const e = main.tamper_backup.findOne();
    if (!e) { print("Nothing to restore."); quit(); }
    audit.events.replaceOne({ _id: e._id }, e);
    main.tamper_backup.drop();
    print(`Entry ${e.seq} is back to its original content.`);' ;;
  *) sed -n '2,4s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac

# This needs the database root password. The application account is not allowed to do any of it.
docker compose exec -T mongo sh -c 'mongosh --quiet -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --file /dev/stdin' <<JS
const main = db.getSiblingDB("approvalchain"), audit = db.getSiblingDB("approvalchain_audit");
$script
JS
