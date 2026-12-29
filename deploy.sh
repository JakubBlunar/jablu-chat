#!/usr/bin/env bash
set -euo pipefail

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.traefik.yml)

echo "╔══════════════════════════════════════════╗"
echo "║         Jablu - Deploy Script            ║"
echo "╚══════════════════════════════════════════╝"
echo ""

echo "→ Pulling latest changes..."
git pull

# Validate the configured services, including optional TURN from .env.
"${COMPOSE[@]}" config --quiet

echo ""
echo "→ Ensuring the maintenance page is running..."
"${COMPOSE[@]}" up -d maintenance

echo ""
echo "→ Building and starting containers..."
"${COMPOSE[@]}" up -d --build

echo ""
echo "→ Waiting for API to be healthy..."
timeout=60
elapsed=0
until "${COMPOSE[@]}" exec -T api wget -q --spider http://localhost:3001/api/health 2>/dev/null; do
  sleep 2
  elapsed=$((elapsed + 2))
  if [ $elapsed -ge $timeout ]; then
    echo "  ✗ API did not become healthy within ${timeout}s"
    echo "  Check logs: ${COMPOSE[*]} logs api --tail 30"
    exit 1
  fi
done
echo "  ✓ API is healthy"

echo ""
echo "→ Restarting Nginx (pick up new DNS)..."
"${COMPOSE[@]}" restart nginx
sleep 2

echo ""
echo "→ Checking public HTTP statuses..."
if [ -f .env ]; then
  SERVER_HOST="$(grep -E '^SERVER_HOST=' .env | tail -n1 | cut -d= -f2- | tr -d '"' | tr -d "'" | tr -d $'\r')"
fi
if [ -n "${SERVER_HOST:-}" ] && [ "${SERVER_HOST}" != "localhost" ]; then
  public_ok=0
  for _ in 1 2 3 4 5 6; do
    page_code="$(curl -sS -o /tmp/jablu-deploy-page.out -w '%{http_code}' --max-time 15 "https://${SERVER_HOST}/" || true)"
    api_code="$(curl -sS -o /tmp/jablu-deploy-api.out -w '%{http_code}' --max-time 15 "https://${SERVER_HOST}/api/health" || true)"
    echo "  GET /            → ${page_code:-000}"
    echo "  GET /api/health  → ${api_code:-000}"
    if [ "${page_code}" = "200" ] && [ "${api_code}" = "200" ]; then
      public_ok=1
      break
    fi
    sleep 3
  done
  if [ "${public_ok}" != "1" ]; then
    echo "  ✗ Public endpoints are not healthy after deploy"
    echo "  Page body (first 200 chars):"
    head -c 200 /tmp/jablu-deploy-page.out 2>/dev/null || true
    echo ""
    echo "  API body:"
    cat /tmp/jablu-deploy-api.out 2>/dev/null || true
    echo ""
    exit 1
  fi
  echo "  ✓ Site and API are returning 200"
  rm -f /tmp/jablu-deploy-page.out /tmp/jablu-deploy-api.out
else
  echo "  (skipped public HTTPS check — SERVER_HOST is unset or localhost)"
fi

echo ""
echo "→ Cleaning up unused Docker images..."
docker image prune -a -f | tail -1
echo "→ Cleaning up build cache (keeping 2GB)..."
docker builder prune -f --keep-storage=2GB | tail -1

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║         Deploy Complete!                 ║"
echo "╚══════════════════════════════════════════╝"
echo ""
echo "  Services:"
"${COMPOSE[@]}" ps --format "table {{.Name}}\t{{.Status}}"
echo ""
