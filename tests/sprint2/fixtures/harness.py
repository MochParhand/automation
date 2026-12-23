"""Shared test runtime harness managing API server, PG connection, mocks, and teardown."""

from __future__ import annotations

import shutil
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from .config import (
    QA_ADMIN_EMAIL,
    QA_ADMIN_PASSWORD,
    WORKSPACES_DIR,
    QaConfig,
    allocate_free_port,
)
from .http_client import ApiClient
from .pg import PgConnection, wait_for_postgres
from .processes import ManagedBackendProcess, start_core_api, start_worker
from mocks.servers import MockLlmServer, MockWebhookServer


@dataclass
class QaRuntime:
    config: QaConfig
    api_port: int
    base_url: str
    core_api: ManagedBackendProcess
    admin_client: ApiClient
    admin_user: dict[str, Any]
    pg: PgConnection
    mock_llm: MockLlmServer
    mock_webhook: MockWebhookServer
    created_divisions: list[str] = field(default_factory=list)
    created_providers: list[str] = field(default_factory=list)
    created_users: list[str] = field(default_factory=list)
    created_task_ids: list[str] = field(default_factory=list)
    workers: list[ManagedBackendProcess] = field(default_factory=list)

    def new_db(self) -> PgConnection:
        return wait_for_postgres(self.config.db, timeout=10.0)

    def anon_client(self) -> ApiClient:
        return ApiClient(self.base_url)

    def create_user_and_client(self, email: str, password: str, role: str) -> tuple[dict[str, Any], ApiClient]:
        resp = self.admin_client.post(
            "/users",
            {"email": email, "password": password, "role": role},
        )
        if resp.status != 200:
            raise AssertionError(f"Gagal membuat user {role} ({resp.status}): {resp.text}")
        user = resp.json_data
        self.created_users.append(user["id"])

        login = self.anon_client().post("/auth/login", {"email": email, "password": password})
        if login.status != 200:
            raise AssertionError(f"Gagal login user {email} ({login.status}): {login.text}")
        return user, self.anon_client().with_token(login.json_data["token"])

    def create_provider(
        self,
        name_prefix: str = "QA Mock Provider",
        adapter_type: str = "openai_compatible",
        base_url: str | None = None,
        model_name: str = "qa-mock-model",
        api_key: str = "sk-qa-synthetic-key-9999",
        input_cost: float = 1.0,
        output_cost: float = 2.0,
        is_flat_rate: bool = False,
        is_active: bool = True,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "name": f"{name_prefix} {uuid.uuid4().hex[:8]}",
            "adapter_type": adapter_type,
            "base_url": base_url or self.mock_llm.base_url,
            "model_name": model_name,
            "api_key": api_key,
            "input_cost_per_1m": input_cost,
            "output_cost_per_1m": output_cost,
            "is_flat_rate": is_flat_rate,
            "is_active": is_active,
        }
        resp = self.admin_client.post("/providers", payload)
        if resp.status != 200:
            raise AssertionError(f"Gagal membuat provider ({resp.status}): {resp.text}")
        prov = resp.json_data
        self.created_providers.append(prov["id"])
        return prov

    def create_division(
        self,
        name_prefix: str = "QA Division",
        monthly_budget_usd: float = 100.0,
        is_active: bool = True,
    ) -> dict[str, Any]:
        resp = self.admin_client.post(
            "/divisions",
            {
                "name": f"{name_prefix} {uuid.uuid4().hex[:8]}",
                "monthly_budget_usd": monthly_budget_usd,
                "is_active": is_active,
            },
        )
        if resp.status != 200:
            raise AssertionError(f"Gagal membuat divisi ({resp.status}): {resp.text}")
        div = resp.json_data["division"] if "division" in resp.json_data else resp.json_data
        self.created_divisions.append(div["id"])
        return div

    def create_agent(
        self,
        division_id: str,
        provider_id: str,
        name_prefix: str = "QA-Agent",
        role: str = "QA Worker",
        system_prompt: str = "Jawab dengan ringkas dalam Bahasa Indonesia.",
        allowed_tools: list[str] | None = None,
        fallback_provider_id: str | None = None,
        next_agent_id: str | None = None,
        schedule_cron: str | None = None,
        is_active: bool = True,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "division_id": division_id,
            "name": f"{name_prefix}-{uuid.uuid4().hex[:6]}",
            "role": role,
            "system_prompt": system_prompt,
            "primary_provider_id": provider_id,
            "allowed_tools": allowed_tools or [],
            "is_active": is_active,
        }
        if fallback_provider_id is not None:
            payload["fallback_provider_id"] = fallback_provider_id
        if next_agent_id is not None:
            payload["next_agent_id"] = next_agent_id
        if schedule_cron is not None:
            payload["schedule_cron"] = schedule_cron
        resp = self.admin_client.post("/agents", payload)
        if resp.status != 200:
            raise AssertionError(f"Gagal membuat agen ({resp.status}): {resp.text}")
        return resp.json_data

    def spawn_worker(
        self,
        worker_id: str | None = None,
        lease_seconds: int = 6,
        extra_env: dict[str, str] | None = None,
    ) -> ManagedBackendProcess:
        wid = worker_id or f"qa-worker-{uuid.uuid4().hex[:6]}"
        proc = start_worker(self.config, worker_id=wid, lease_seconds=lease_seconds, extra_env=extra_env)
        self.workers.append(proc)
        return proc

    def stop_all_workers(self) -> None:
        while self.workers:
            w = self.workers.pop()
            w.stop()

    def track_task(self, task_id: str) -> str:
        if task_id not in self.created_task_ids:
            self.created_task_ids.append(task_id)
        return task_id

    def wait_for_task_status(
        self,
        task_id: str,
        target_statuses: str | tuple[str, ...],
        timeout: float = 20.0,
    ) -> dict[str, Any]:
        if isinstance(target_statuses, str):
            targets = (target_statuses,)
        else:
            targets = target_statuses
        deadline = time.monotonic() + timeout
        last_status = None
        while time.monotonic() < deadline:
            rows = self.pg.query(
                "SELECT id, status, output_result, feedback, worker_id, claim_token, attempt_count, approved_proposal_id "
                "FROM tasks WHERE id = %s",
                task_id,
            )
            if rows:
                row = rows[0]
                last_status = row["status"]
                if last_status in targets:
                    return row
            time.sleep(0.15)
        logs = self.pg.query(
            "SELECT level, message, created_at FROM task_logs WHERE task_id = %s ORDER BY created_at",
            task_id,
        )
        raise TimeoutError(
            f"Task {task_id} tidak mencapai {targets} dalam {timeout}s (terakhir: {last_status}); logs={logs}"
        )

    def clear_notification_settings(self) -> None:
        self.admin_client.put(
            "/settings",
            {
                "telegram_bot_token": None,
                "telegram_chat_id": None,
                "notification_webhook_url": None,
            },
        )

    def cleanup_fixtures(self) -> None:
        self.stop_all_workers()
        try:
            self.clear_notification_settings()
        except Exception:
            pass

        # Discover any child/scheduled tasks created under tracked divisions before deleting them.
        for div_id in self.created_divisions:
            rows = self.pg.query("SELECT id FROM tasks WHERE division_id = %s", div_id)
            for row in rows:
                if row["id"]:
                    self.track_task(row["id"])

        for tid in self.created_task_ids:
            ws = WORKSPACES_DIR / tid
            if ws.exists():
                shutil.rmtree(ws, ignore_errors=True)
        self.created_task_ids.clear()

        for div_id in reversed(self.created_divisions):
            self.pg.execute("DELETE FROM api_usage WHERE division_id = %s", div_id)
            self.pg.execute(
                "DELETE FROM action_decision_audit WHERE task_id IN (SELECT id FROM tasks WHERE division_id = %s)",
                div_id,
            )
            self.pg.execute("UPDATE tasks SET approved_proposal_id = NULL WHERE division_id = %s", div_id)
            self.pg.execute(
                "DELETE FROM action_proposals WHERE task_id IN (SELECT id FROM tasks WHERE division_id = %s)",
                div_id,
            )
            self.pg.execute(
                "DELETE FROM task_logs WHERE task_id IN (SELECT id FROM tasks WHERE division_id = %s)",
                div_id,
            )
            self.pg.execute("DELETE FROM command_idempotency WHERE division_id = %s", div_id)
            self.pg.execute("UPDATE tasks SET parent_task_id = NULL WHERE division_id = %s", div_id)
            self.pg.execute("DELETE FROM tasks WHERE division_id = %s", div_id)
            self.pg.execute("DELETE FROM knowledge_docs WHERE division_id = %s", div_id)
            self.pg.execute("UPDATE agents SET next_agent_id = NULL WHERE division_id = %s", div_id)
            self.pg.execute("DELETE FROM agents WHERE division_id = %s", div_id)
            self.pg.execute("DELETE FROM divisions WHERE id = %s", div_id)
        self.created_divisions.clear()

        for prov_id in reversed(self.created_providers):
            self.pg.execute("DELETE FROM api_usage WHERE provider_id = %s", prov_id)
            self.pg.execute("DELETE FROM llm_providers WHERE id = %s", prov_id)
        self.created_providers.clear()

        for uid in reversed(self.created_users):
            self.pg.execute("DELETE FROM app_sessions WHERE user_id = %s", uid)
            self.pg.execute("DELETE FROM app_users WHERE id = %s", uid)
        self.created_users.clear()

    def shutdown(self) -> None:
        try:
            self.cleanup_fixtures()
        finally:
            try:
                self.pg.close()
            except Exception:
                pass
            self.core_api.stop()
            self.mock_llm.close()
            self.mock_webhook.close()


_CURRENT_RUNTIME: QaRuntime | None = None


def set_runtime(rt: QaRuntime) -> None:
    global _CURRENT_RUNTIME
    _CURRENT_RUNTIME = rt


def get_runtime() -> QaRuntime:
    if _CURRENT_RUNTIME is None:
        raise RuntimeError("QaRuntime belum diinisialisasi. Jalankan suite melalui tests/sprint2/run.py.")
    return _CURRENT_RUNTIME


def bootstrap_runtime(cfg: QaConfig) -> QaRuntime:
    pg = wait_for_postgres(cfg.db, timeout=20.0)
    pg.close()

    api_port = allocate_free_port()
    core_api = start_core_api(cfg, api_port)
    base_url = f"http://127.0.0.1:{api_port}/api/v1"
    anon = ApiClient(base_url)

    setup_check = anon.get("/auth/setup")
    if setup_check.status != 200 or not isinstance(setup_check.json_data, dict):
        core_api.stop()
        raise RuntimeError(f"GET /auth/setup gagal ({setup_check.status}): {setup_check.text}")

    if setup_check.json_data.get("needs_setup") is True:
        # Anonymous check before bootstrap is also covered explicitly inside test_auth.py.
        resp = anon.post(
            "/auth/setup",
            {
                "token": cfg.api_token,
                "email": QA_ADMIN_EMAIL,
                "password": QA_ADMIN_PASSWORD,
            },
        )
        if resp.status != 200:
            core_api.stop()
            raise RuntimeError(f"POST /auth/setup gagal ({resp.status}): {resp.text}")
        auth_data = resp.json_data
    else:
        resp = anon.post(
            "/auth/login",
            {"email": QA_ADMIN_EMAIL, "password": QA_ADMIN_PASSWORD},
        )
        if resp.status != 200:
            core_api.stop()
            raise RuntimeError(
                f"Database uji sudah memiliki user (needs_setup=false) dan login {QA_ADMIN_EMAIL} gagal ({resp.status}). "
                "Gunakan database *_test yang kosong atau milik QA."
            )
        auth_data = resp.json_data

    admin_client = anon.with_token(auth_data["token"])
    pg_conn = wait_for_postgres(cfg.db, timeout=10.0)
    mock_llm = MockLlmServer()
    mock_webhook = MockWebhookServer()

    rt = QaRuntime(
        config=cfg,
        api_port=api_port,
        base_url=base_url,
        core_api=core_api,
        admin_client=admin_client,
        admin_user=auth_data["user"],
        pg=pg_conn,
        mock_llm=mock_llm,
        mock_webhook=mock_webhook,
    )
    set_runtime(rt)
    return rt
