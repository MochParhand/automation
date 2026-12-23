"""Validated QA environment configuration, binary discovery, and ephemeral secrets."""

from __future__ import annotations

import os
import secrets
import socket
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlparse

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = REPO_ROOT / "backend"
WORKSPACES_DIR = BACKEND_DIR / "workspaces"

QA_ADMIN_EMAIL = "qa-admin@example.invalid"
QA_ADMIN_PASSWORD = "Qa-Admin-Test-Pass-2026!"


class PrerequisiteError(RuntimeError):
    """Raised when required QA runtime prerequisites or safety checks fail."""


@dataclass(frozen=True)
class DbInfo:
    url: str
    host: str
    port: int
    user: str
    password: str
    database: str


@dataclass(frozen=True)
class QaConfig:
    repo_root: Path
    db: DbInfo
    core_api_bin: Path
    worker_bin: Path
    api_token: str
    secret_encryption_key: str
    frontend_origin: str = "http://localhost:5173"


def parse_and_validate_test_db_url(raw_url: str | None) -> DbInfo:
    if not raw_url or not raw_url.strip():
        raise PrerequisiteError(
            "TEST_DATABASE_URL wajib diisi dan harus mengarah ke database PostgreSQL lokal berakhiran _test."
        )
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("postgres", "postgresql"):
        raise PrerequisiteError(
            f"Skema TEST_DATABASE_URL tidak valid ({parsed.scheme!r}); gunakan postgres:// atau postgresql://."
        )
    host = (parsed.hostname or "").strip().lower()
    if host not in LOCAL_HOSTS:
        raise PrerequisiteError(
            f"TEST_DATABASE_URL ditolak karena host bukan loopback lokal ({host!r}). Gunakan 127.0.0.1, localhost, atau ::1."
        )
    database = unquote(parsed.path.lstrip("/")).strip()
    if not database or not database.endswith("_test"):
        raise PrerequisiteError(
            f"TEST_DATABASE_URL ditolak karena nama database ({database!r}) harus berakhiran _test."
        )
    user = unquote(parsed.username or "")
    if not user:
        raise PrerequisiteError("TEST_DATABASE_URL harus mencantumkan username database.")
    password = unquote(parsed.password or "")
    port = parsed.port or 5432
    return DbInfo(
        url=url,
        host=host,
        port=port,
        user=user,
        password=password,
        database=database,
    )


def find_backend_binary(name: str, env_override: str) -> Path:
    explicit = os.environ.get(env_override, "").strip()
    if explicit:
        path = Path(explicit)
        if path.is_file():
            return path
        raise PrerequisiteError(f"{env_override}={explicit} tidak ditemukan sebagai file executable.")

    exe_name = f"{name}.exe" if os.name == "nt" else name
    candidates = [
        BACKEND_DIR / "target" / "debug" / exe_name,
        BACKEND_DIR / "target" / "release" / exe_name,
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise PrerequisiteError(
        f"Binary backend '{exe_name}' tidak ditemukan di backend/target/{{debug,release}}. "
        "Jalankan 'cargo build --workspace --locked' dari direktori backend/ terlebih dahulu."
    )


def resolve_ephemeral_secrets() -> tuple[str, str]:
    api_token = os.environ.get("API_TOKEN", "").strip()
    if not api_token or api_token.startswith("replace-with-") or len(api_token) < 32:
        api_token = secrets.token_hex(32)

    enc_key = os.environ.get("SECRET_ENCRYPTION_KEY", "").strip()
    is_valid_hex = (
        len(enc_key) == 64
        and not enc_key.startswith("00000000")
        and all(ch in "0123456789abcdefABCDEF" for ch in enc_key)
    )
    if not is_valid_hex:
        enc_key = secrets.token_hex(32)
    return api_token, enc_key


def allocate_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def load_qa_config() -> QaConfig:
    db = parse_and_validate_test_db_url(os.environ.get("TEST_DATABASE_URL"))
    core_api_bin = find_backend_binary("core-api", "CORE_API_BIN")
    worker_bin = find_backend_binary("worker", "WORKER_BIN")
    api_token, enc_key = resolve_ephemeral_secrets()
    return QaConfig(
        repo_root=REPO_ROOT,
        db=db,
        core_api_bin=core_api_bin,
        worker_bin=worker_bin,
        api_token=api_token,
        secret_encryption_key=enc_key,
    )
