#!/usr/bin/env bash
set -euo pipefail

# Safe PostgreSQL logical backup (custom format, compressed) via Docker Compose.
# Does not print credentials or modify database state.
#
# Environment overrides:
#   COMPOSE_PROJECT_NAME : Compose project name (optional)
#   COMPOSE_FILE         : Compose file path (default: docker-compose.yml)
#   PG_SERVICE           : Postgres service name (default: postgres)
#   BACKUP_DIR           : Output directory (default: ./backups)

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
PG_SERVICE="${PG_SERVICE:-postgres}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "${BACKUP_DIR}"
OUT_FILE="${BACKUP_DIR}/postgres-${TIMESTAMP}.dump"

compose_args=(-f "${COMPOSE_FILE}")
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_args=(-p "${COMPOSE_PROJECT_NAME}" "${compose_args[@]}")
fi

echo "Creating PostgreSQL backup -> ${OUT_FILE}"
docker compose "${compose_args[@]}" exec -T "${PG_SERVICE}" \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6 --no-owner --no-privileges' \
  > "${OUT_FILE}"

if [[ ! -s "${OUT_FILE}" ]]; then
  echo "ERROR: backup file is empty: ${OUT_FILE}" >&2
  rm -f "${OUT_FILE}"
  exit 1
fi

sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
echo "Backup verified ($(wc -c < "${OUT_FILE}") bytes) with checksum ${OUT_FILE}.sha256"
