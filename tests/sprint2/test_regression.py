"""QA suite for Sprint 2 Core Regression: Health, Providers, Fallback, Budget, Scheduler, Workspace & Operations (T10)."""

from __future__ import annotations

import json
import time
import unittest
import uuid

from fixtures.harness import get_runtime
from mocks.servers import MockLlmServer


class TestRegressionSuite(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.rt.mock_llm.reset()
        self.rt.mock_webhook.reset()

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def test_health_tools_and_encrypted_provider_storage(self) -> None:
        health = self.rt.admin_client.get("/health")
        self.assertEqual(health.status, 200)
        self.assertEqual(health.json_data, {"status": "ok", "db": "connected"})

        tools = self.rt.admin_client.get("/tools")
        self.assertEqual(tools.status, 200)
        tool_names = {t["name"] for t in tools.json_data}
        for expected in ("web_search", "webhook_post", "workspace_write_file", "youtube_upload", "workspace_run_command"):
            self.assertIn(expected, tool_names)

        prov = self.rt.create_provider("EncryptedCheck", api_key="sk-synthetic-check-4321")
        self.assertTrue(prov["has_api_key"])
        self.assertEqual(prov["api_key_masked"], "••••4321")
        self.assertNotIn("sk-synthetic-check-4321", json.dumps(prov))

        stored = self.rt.pg.scalar("SELECT api_key FROM llm_providers WHERE id = %s", prov["id"])
        self.assertIsNotNone(stored)
        self.assertTrue(stored.startswith("enc:v1:"), stored)
        self.assertNotIn("sk-synthetic-check-4321", stored)

    def test_provider_auto_fallback_and_gemini_interactions_mock(self) -> None:
        fallback_server = MockLlmServer()
        try:
            primary = self.rt.create_provider(
                "Primary-503",
                adapter_type="gemini",
                base_url=self.rt.mock_llm.base_url + "/v1beta",
                model_name="gemini-3-flash-preview",
                api_key="AQ.synthetic_qa_mock_key_0001",
            )
            fallback = self.rt.create_provider(
                "Fallback-200",
                adapter_type="openai_compatible",
                base_url=fallback_server.base_url,
                model_name="fallback-model",
                api_key="sk-fallback-0002",
            )
            div = self.rt.create_division("Div-Fallback")
            agent = self.rt.create_agent(
                div["id"],
                primary["id"],
                "FallbackAgent",
                fallback_provider_id=fallback["id"],
            )

            # Primary mengembalikan 503 -> langsung fallback ke provider cadangan
            self.rt.mock_llm.enqueue({"status": 503, "error": "temporary overload"})
            fallback_server.enqueue({"content": json.dumps({"final": "Berhasil lewat provider fallback"}), "input_tokens": 15, "output_tokens": 7})

            self.rt.spawn_worker("qa-fallback", lease_seconds=6)
            cmd = self.rt.admin_client.post(
                f"/divisions/{div['id']}/commands",
                {"agent_id": agent["id"], "instruction": "Uji provider fallback"},
                extra_headers={"Idempotency-Key": str(uuid.uuid4())},
            )
            self.assertEqual(cmd.status, 200, cmd.text)
            task_id = self.rt.track_task(cmd.json_data["id"])

            row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
            self.assertEqual(json.loads(row["output_result"])["content"], "Berhasil lewat provider fallback")
            self.assertEqual(self.rt.mock_llm.call_count, 1)
            self.assertIn("/v1beta/interactions", self.rt.mock_llm.requests[0]["path"])
            self.assertEqual(fallback_server.call_count, 1)
        finally:
            fallback_server.close()

    def test_budget_enforcement_usage_summary_and_activity_audit(self) -> None:
        prov = self.rt.create_provider("FinOpsProv", input_cost=1000.0, output_cost=1000.0)
        div = self.rt.create_division("Div-Budget", monthly_budget_usd=0.05)
        agent = self.rt.create_agent(div["id"], prov["id"], "BudgetAgent")

        # 100 token * $1000/1M = $0.10 (> $0.05 budget)
        self.rt.mock_llm.enqueue({"content": json.dumps({"final": "Selesai berbiaya"}), "input_tokens": 60, "output_tokens": 40})
        self.rt.spawn_worker("qa-budget", lease_seconds=6)

        cmd1 = self.rt.admin_client.post(
            f"/divisions/{div['id']}/commands",
            {"agent_id": agent["id"], "instruction": "Task pertama dalam anggaran"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd1.status, 200, cmd1.text)
        self.rt.wait_for_task_status(self.rt.track_task(cmd1.json_data["id"]), "waiting_approval", timeout=20.0)

        # Sekarang anggaran habis -> command baru ditolak 409 BUDGET_EXCEEDED
        cmd2 = self.rt.admin_client.post(
            f"/divisions/{div['id']}/commands",
            {"agent_id": agent["id"], "instruction": "Harus ditolak karena anggaran habis"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd2.status, 409, cmd2.text)
        self.assertEqual(cmd2.error_code, "BUDGET_EXCEEDED")

        usage = self.rt.admin_client.get("/usage/summary")
        self.assertEqual(usage.status, 200)
        self.assertGreater(usage.json_data["total_tokens"], 0)
        div_usage = next(d for d in usage.json_data["by_division"] if d["division_id"] == div["id"])
        self.assertGreater(div_usage["cost_usd"], 0.05)

        act = self.rt.admin_client.get("/activity")
        self.assertEqual(act.status, 200)
        self.assertIsInstance(act.json_data, list)

    def test_workspace_artifacts_download_and_path_traversal_blocked(self) -> None:
        prov = self.rt.create_provider("WorkspaceProv")
        div = self.rt.create_division("Div-Workspace")
        agent = self.rt.create_agent(
            div["id"],
            prov["id"],
            "WorkspaceAgent",
            allowed_tools=["workspace_write_file"],
        )
        marker = "Laporan UTF-8 Sprint 2 🚀"
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "workspace_write_file",
                        "arguments": {"path": "sub/laporan.txt", "content": marker},
                    },
                    ensure_ascii=False,
                )
            },
            {"content": json.dumps({"final": "Artefak selesai ditulis"})},
        )
        self.rt.spawn_worker("qa-ws", lease_seconds=6)
        cmd = self.rt.admin_client.post(
            f"/divisions/{div['id']}/commands",
            {"agent_id": agent["id"], "instruction": "Tulis artefak workspace"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd.status, 200)
        task_id = self.rt.track_task(cmd.json_data["id"])
        self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)

        listing = self.rt.admin_client.get(f"/tasks/{task_id}/artifacts")
        self.assertEqual(listing.status, 200, listing.text)
        names = [item["name"] for item in listing.json_data]
        self.assertIn("sub/laporan.txt", names)

        dl = self.rt.admin_client.get(f"/tasks/{task_id}/artifacts/sub/laporan.txt")
        self.assertEqual(dl.status, 200)
        self.assertEqual(dl.text, marker)

        traversal = self.rt.admin_client.get(f"/tasks/{task_id}/artifacts/..%2F..%2FCargo.toml")
        self.assertIn(traversal.status, (400, 404))

    def test_scheduler_cron_validation_and_live_scheduled_execution(self) -> None:
        prov = self.rt.create_provider("SchedProv")
        div = self.rt.create_division("Div-Sched")

        bad_agent = self.rt.admin_client.post(
            "/agents",
            {
                "division_id": div["id"],
                "name": "BadCronAgent",
                "role": "scheduler",
                "system_prompt": "Uji",
                "primary_provider_id": prov["id"],
                "schedule_cron": "not-a-cron",
            },
        )
        self.assertEqual(bad_agent.status, 400, bad_agent.text)
        self.assertEqual(bad_agent.error_code, "INVALID_CRON")

        self.rt.mock_llm.reset(default_content=json.dumps({"final": "Tugas terjadwal selesai"}))
        # Gunakan ekspresi cron 6-field per 2 detik sehingga dieksekusi live oleh worker
        agent = self.rt.create_agent(
            div["id"],
            prov["id"],
            "CronAgent",
            schedule_cron="*/2 * * * * *",
        )
        self.rt.spawn_worker("qa-sched", lease_seconds=6)

        deadline = time.monotonic() + 12.0
        sched_tasks = []
        while time.monotonic() < deadline:
            sched_tasks = self.rt.pg.query(
                "SELECT id, status FROM tasks WHERE division_id = %s AND agent_id = %s ORDER BY created_at",
                div["id"],
                agent["id"],
            )
            if any(t["status"] == "waiting_approval" for t in sched_tasks):
                break
            time.sleep(0.25)

        self.assertGreaterEqual(len(sched_tasks), 1, "Scheduler tidak membuat task dalam 12s")
        self.assertTrue(
            any(t["status"] == "waiting_approval" for t in sched_tasks),
            f"Scheduled task belum selesai diproses worker: {sched_tasks}",
        )

    def test_knowledge_and_intelligence_options(self) -> None:
        prov = self.rt.create_provider("IntelProv")
        div = self.rt.create_division("Div-Intel")
        agent = self.rt.create_agent(div["id"], prov["id"], "IntelAgent")

        add_doc = self.rt.admin_client.post(
            f"/knowledge/{div['id']}",
            {"title": "Panduan QA", "body": "Kata kunci unik qa_intel_marker untuk pencarian"},
        )
        self.assertEqual(add_doc.status, 200, add_doc.text)
        doc_id = add_doc.json_data["id"]

        docs = self.rt.admin_client.get(f"/knowledge/{div['id']}")
        self.assertEqual(docs.status, 200)
        self.assertTrue(any(d["id"] == doc_id for d in docs.json_data))

        opts = self.rt.admin_client.put(
            f"/agents/{agent['id']}/intelligence",
            {"memory_enabled": True, "supervisor": False, "forget": True},
        )
        self.assertEqual(opts.status, 200, opts.text)
        self.assertTrue(opts.json_data["memory_enabled"])
        self.assertFalse(opts.json_data["supervisor"])
        memory_since = self.rt.pg.scalar("SELECT memory_since FROM agents WHERE id = %s", agent["id"])
        self.assertIsNotNone(memory_since)

        del_doc = self.rt.admin_client.delete(f"/knowledge/{div['id']}/{doc_id}")
        self.assertEqual(del_doc.status, 200)
