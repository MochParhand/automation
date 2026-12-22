#!/usr/bin/env bash
set -euo pipefail

# 1. Verify the worker binary is running as PID 1
if [[ ! -r /proc/1/cmdline ]] || ! tr '\0' ' ' < /proc/1/cmdline | grep -q 'worker'; then
  echo "worker process not running on PID 1" >&2
  exit 1
fi

# 2. Verify shared workspace directory exists and is writable
WORKSPACE_ROOT="${WORKSPACES_DIR:-/app/backend/workspaces}"
if [[ ! -d "${WORKSPACE_ROOT}" || ! -w "${WORKSPACE_ROOT}" ]]; then
  echo "workspace directory is missing or not writable: ${WORKSPACE_ROOT}" >&2
  exit 1
fi

# 3. Verify PostgreSQL TCP reachability without logging credentials
DB_HOST="${POSTGRES_HOST:-postgres}"
DB_PORT="${POSTGRES_PORT_INTERNAL:-5432}"

if [[ -n "${DATABASE_URL:-}" ]]; then
  # Extract host[:port] from postgres://user:pass@host:port/db without printing DATABASE_URL
  hostport="${DATABASE_URL#*@}"
  hostport="${hostport%%/*}"
  hostport="${hostport%%\?*}"
  if [[ "${hostport}" == *:* ]]; then
    DB_HOST="${hostport%%:*}"
    DB_PORT="${hostport##*:}"
  elif [[ -n "${hostport}" ]]; then
    DB_HOST="${hostport}"
  fi
fi

if ! timeout 3 bash -c "exec 3<>/dev/tcp/${DB_HOST}/${DB_PORT}" 2>/dev/null; then
  echo "database endpoint unreachable (${DB_HOST}:${DB_PORT})" >&2
  exit 1
fi

exit 0
