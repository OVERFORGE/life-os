#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f ".env.production" ]; then
  echo "ERROR: .env.production not found in ${ROOT_DIR}."
  echo "Copy .env.production.example to .env.production and fill in your secrets first."
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env.production
set +a

if [ -z "${LIFEOS_DOMAIN:-}" ]; then
  echo "ERROR: LIFEOS_DOMAIN is not set in .env.production."
  exit 1
fi

echo "=== Deploying LifeOS for ${LIFEOS_DOMAIN} ==="

if [ -d ".git" ]; then
  echo "[1/4] Pulling latest code..."
  git pull --ff-only
fi

if command -v systemctl >/dev/null 2>&1; then
  if ! systemctl is-enabled --quiet docker 2>/dev/null; then
    sudo systemctl enable docker >/dev/null 2>&1 || true
  fi
fi

echo "[2/4] Building and starting containers..."
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build --remove-orphans

echo "[3/4] Pruning dangling images..."
docker image prune -f

echo "[4/4] Verifying health..."
sleep 5
if docker compose -f docker-compose.prod.yml --env-file .env.production exec -T web \
  node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
  echo "Container healthcheck PASSED."
else
  echo "WARNING: Container healthcheck did not pass yet. Check: docker compose -f docker-compose.prod.yml logs -f web"
  exit 1
fi

echo "Done! HTTPS endpoint: https://${LIFEOS_DOMAIN}/api/health"
