#!/usr/bin/env bash
set -euo pipefail

# Safe PostgreSQL restore verification script targeting an ISOLATED *_test database.
# Refuses to restore into any database name that does not end with `_test`.
#
# Usage:
#   ./docker/scripts/restore-postgres-test.sh <backup.dump> [target_db_test]
#
# Environment overrides:
#   COMPOSE_PROJECT_NAME : Compose project name (optional)
#   COMPOSE_FILE         : Compose file path (default: docker-compose.yml)
#   PG_SERVICE           : Postgres service name (default: postgres)

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup.dump> [target_db_test]" >&2
  exit 1
fi

BACKUP_FILE="$1"
TARGET_DB="${2:-automation_restore_test}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
PG_SERVICE="${PG_SERVICE:-postgres}"

if [[ ! -f "${BACKUP_FILE}" || ! -s "${BACKUP_FILE}" ]]; then
  echo "ERROR: backup file missing or empty: ${BACKUP_FILE}" >&2
  exit 1
fi

if [[ "${TARGET_DB}" != *_test ]]; then
  echo "ERROR: refusing to restore into '${TARGET_DB}' — target database name MUST end with '_test'." >&2
  exit 1
fi

if [[ ! "${TARGET_DB}" =~ ^[a-zA-Z0-9_]+$ ]]; then
  echo "ERROR: invalid target database name: ${TARGET_DB}" >&2
  exit 1
fi

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

compose_args=(-f "${COMPOSE_FILE}")
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_args=(-p "${COMPOSE_PROJECT_NAME}" "${compose_args[@]}")
fi

echo "Preparing isolated test database '${TARGET_DB}'..."
docker compose "${compose_args[@]}" exec -T "${PG_SERVICE}" \
  sh -c "psql -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d postgres -c \"DROP DATABASE IF EXISTS ${TARGET_DB};\" -c \"CREATE DATABASE ${TARGET_DB};\""

echo "Restoring '${BACKUP_FILE}' into '${TARGET_DB}'..."
docker compose "${compose_args[@]}" exec -T "${PG_SERVICE}" \
  sh -c "pg_restore -U \"\$POSTGRES_USER\" -d \"${TARGET_DB}\" --no-owner --no-privileges --exit-on-error" \
  < "${BACKUP_FILE}"

echo "Verifying restored schema tables in '${TARGET_DB}'..."
docker compose "${compose_args[@]}" exec -T "${PG_SERVICE}" \
  sh -c "psql -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d \"${TARGET_DB}\" -c \"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;\""

echo "Restore verification into '${TARGET_DB}' completed successfully."
