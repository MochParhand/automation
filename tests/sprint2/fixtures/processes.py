"""Managed subprocesses for isolated core-api and worker binaries during QA."""

from __future__ import annotations

import os
import subprocess
import time
from collections import deque
from pathlib import Path
from typing import IO

from .config import QaConfig
from .http_client import ApiClient

SENSITIVE_OR_EXTERNAL_VARS = (
    "GEMINI_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "FAL_KEY",
    "PIXABAY_API_KEY",
    "YOUTUBE_CLIENT_ID",
    "YOUTUBE_CLIENT_SECRET",
    "YOUTUBE_REFRESH_TOKEN",
    "YOUTUBE_ACCESS_TOKEN",
    "YOUTUBE_API_KEY",
)


def build_isolated_env(
    cfg: QaConfig,
    extra: dict[str, str] | None = None,
) -> dict[str, str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = cfg.db.url
    env["API_TOKEN"] = cfg.api_token
    env["SECRET_ENCRYPTION_KEY"] = cfg.secret_encryption_key
    env["FRONTEND_ORIGIN"] = cfg.frontend_origin
    env["ENABLE_WORKSPACE_COMMANDS"] = "false"
    env.setdefault("RUST_LOG", "core_api=info,worker=info,shared=info")
    # Blank external keys so dotenvy never injects real credentials from a local .env.
    for key in SENSITIVE_OR_EXTERNAL_VARS:
        env[key] = ""
    if extra:
        env.update(extra)
    return env


class ManagedBackendProcess:
    """Lifecycle wrapper for an isolated core-api or worker process."""

    def __init__(
        self,
        binary: Path,
        cwd: Path,
        env: dict[str, str],
        label: str,
    ) -> None:
        self.label = label
        self._log_file = open(
            cwd / f".qa-{label}-{os.getpid()}-{time.time_ns()}.log",
            "w+",
            encoding="utf-8",
            errors="replace",
        )
        self._log_path = Path(self._log_file.name)
        self.proc = subprocess.Popen(
            [str(binary)],
            cwd=str(cwd),
            env=env,
            stdout=self._log_file,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def is_running(self) -> bool:
        return self.proc.poll() is None

    def read_logs(self, max_lines: int = 80) -> str:
        try:
            self._log_file.flush()
            with open(self._log_path, "r", encoding="utf-8", errors="replace") as fh:
                lines = deque(fh, maxlen=max_lines)
            return "".join(lines)
        except OSError:
            return ""

    def stop(self, hard: bool = False, timeout: float = 5.0) -> None:
        if self.proc.poll() is None:
            try:
                if hard:
                    self.proc.kill()
                else:
                    self.proc.terminate()
                self.proc.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5.0)
        try:
            self._log_file.close()
        except OSError:
            pass
        try:
            self._log_path.unlink(missing_ok=True)
        except OSError:
            pass


def start_core_api(cfg: QaConfig, port: int, extra_env: dict[str, str] | None = None) -> ManagedBackendProcess:
    env = build_isolated_env(
        cfg,
        {
            "PORT": str(port),
            **(extra_env or {}),
        },
    )
    proc = ManagedBackendProcess(cfg.core_api_bin, cfg.repo_root / "backend", env, f"core-api-{port}")
    client = ApiClient(f"http://127.0.0.1:{port}/api/v1")
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        if not proc.is_running():
            logs = proc.read_logs()
            proc.stop()
            raise RuntimeError(f"core-api keluar sebelum siap (code={proc.proc.returncode}):\n{logs}")
        try:
            resp = client.get("/auth/setup", timeout=2.0)
            if resp.status == 200 and isinstance(resp.json_data, dict):
                return proc
        except Exception:
            pass
        time.sleep(0.25)
    logs = proc.read_logs()
    proc.stop()
    raise RuntimeError(f"core-api gagal merespons /auth/setup dalam 30s:\n{logs}")


def start_worker(
    cfg: QaConfig,
    worker_id: str,
    lease_seconds: int = 6,
    extra_env: dict[str, str] | None = None,
) -> ManagedBackendProcess:
    env = build_isolated_env(
        cfg,
        {
            "WORKER_ID": worker_id,
            "WORKER_LEASE_SECONDS": str(lease_seconds),
            **(extra_env or {}),
        },
    )
    proc = ManagedBackendProcess(cfg.worker_bin, cfg.repo_root / "backend", env, worker_id)
    time.sleep(0.8)
    if not proc.is_running():
        logs = proc.read_logs()
        proc.stop()
        raise RuntimeError(f"worker {worker_id} keluar segera:\n{logs}")
    return proc
