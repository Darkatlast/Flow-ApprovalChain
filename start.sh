#!/usr/bin/env bash
# Builds and starts ApprovalChain. On first run it creates .env with random secrets.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  zone=$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)
  umask 077
  sed -e "s|^MASTER_KEY=.*|MASTER_KEY=$(openssl rand -base64 32)|" \
      -e "s|^MONGO_ROOT_PASSWORD=.*|MONGO_ROOT_PASSWORD=$(openssl rand -hex 24)|" \
      -e "s|^MONGO_APP_PASSWORD=.*|MONGO_APP_PASSWORD=$(openssl rand -hex 24)|" \
      -e "s|^TIMEZONE=.*|TIMEZONE=${zone:-UTC}|" .env.example > .env
  echo "Created .env with random secrets (demo mode is on)."
fi

docker compose up -d --build --wait

setting() { sed -n "s/^$1=//p" .env; }
echo
echo "ApprovalChain is running at $(setting PUBLIC_URL)"
if [ "$(setting DEMO_MODE)" = true ]; then
  echo "  Admin:              admin@gmail.com / Admin@123"
  echo "  Everyone else:      listed on the sign-in page"
  echo "  Demo authenticator: $(setting PUBLIC_URL)/demo/authenticator"
fi
