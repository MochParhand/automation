"""QA suite for Worker Reliability: Heartbeat, Leases, Crash Recovery, Fencing & Idempotent Cost (T02)."""

from __future__ import annotations

import json
import threading
import time
import unittest
import uuid

from fixtures.harness import get_runtime


class TestWorkerReliability(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.rt.mock_llm.reset()
        self.rt.mock_webhook.reset()
        self.prov = self.rt.create_provider("WorkerRel", input_cost=1.0, output_cost=2.0)
        self.div = self.rt.create_division("Div-WorkerRel")

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def _enqueue_cmd(self, agent_id: str, instruction: str) -> str:
        resp = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": agent_id, "instruction": instruction},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(resp.status, 200, resp.text)
        return self.rt.track_task(resp.json_data["id"])

    def test_slow_provider_across_two_leases_kept_alive_by_heartbeat(self) -> None:
        agent = self.rt.create_agent(self.div["id"], self.prov["id"], "SlowAgent")
        # Lease 5s (heartbeat tiap ~2s); provider lambat 11s (> 2 periode lease)
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps({"final": "Selesai setelah delay panjang"}),
                "delay_sec": 11.0,
                "input_tokens": 100,
                "output_tokens": 50,
            }
        )
        self.rt.spawn_worker("qa-slow-1", lease_seconds=5)
        self.rt.spawn_worker("qa-slow-2", lease_seconds=5)

        task_id = self._enqueue_cmd(agent["id"], "Uji heartbeat pada provider lambat")

        # Tunggu sampai worker mengklaim dan setidaknya 1 heartbeat terjadi sebelum delay berakhir
        deadline = time.monotonic() + 15.0
        initial_hb = None
        while time.monotonic() < deadline:
            rows = self.rt.pg.query(
                "SELECT status, worker_id, heartbeat_at FROM tasks WHERE id = %s",
                task_id,
            )
            if rows and rows[0]["status"] == "running" and rows[0]["heartbeat_at"]:
                initial_hb = rows[0]["heartbeat_at"]
                break
            time.sleep(0.15)
        self.assertIsNotNone(initial_hb, "Task tidak pernah diklaim worker")

        row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=25.0)
        self.assertEqual(row["attempt_count"], "1")
        self.assertEqual(self.rt.mock_llm.call_count, 1, "Worker kedua tidak boleh mengambil alih saat heartbeat aktif")

        usage_count = self.rt.pg.scalar("SELECT COUNT(*) FROM api_usage WHERE task_id = %s", task_id)
        self.assertEqual(usage_count, "1")

    def test_worker_crash_recovery_after_lease_expiry_and_stale_worker_fencing(self) -> None:
        agent = self.rt.create_agent(self.div["id"], self.prov["id"], "CrashAgent")
        received_ev = threading.Event()
        hold_ev = threading.Event()

        # Panggilan pertama ke Mock LLM akan diblok sampai worker-1 dimatikan
        self.rt.mock_llm.enqueue(
            {
                "on_receive": received_ev,
                "wait_event": hold_ev,
                "wait_timeout": 20.0,
                "content": json.dumps({"final": "Hasil worker lama seharusnya tidak dipakai"}),
            },
            {
                "content": json.dumps({"final": "Dipulihkan aman oleh worker pengganti"}),
                "input_tokens": 25,
                "output_tokens": 10,
            },
        )

        w1 = self.rt.spawn_worker("qa-crash-1", lease_seconds=5)
        task_id = self._enqueue_cmd(agent["id"], "Simulasi crash worker 1")
        self.assertTrue(received_ev.wait(timeout=10.0), "Worker 1 tidak memanggil Mock LLM")

        claimed = self.rt.pg.query(
            "SELECT status, worker_id, claim_token, attempt_count FROM tasks WHERE id = %s",
            task_id,
        )[0]
        self.assertEqual(claimed["status"], "running")
        self.assertEqual(claimed["worker_id"], "qa-crash-1")
        old_claim_token = claimed["claim_token"]
        self.assertIsNotNone(old_claim_token)

        # Matikan paksa worker 1 di tengah jalan, lalu lepas mock server
        w1.stop(hard=True)
        hold_ev.set()

        # Nyalakan worker 2 (lease 5s); menunggu lease w1 habis lalu memulihkan tugas
        self.rt.spawn_worker("qa-recover-2", lease_seconds=5)
        recovered = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        self.assertEqual(recovered["attempt_count"], "2")
        out = json.loads(recovered["output_result"])
        self.assertEqual(out["content"], "Dipulihkan aman oleh worker pengganti")

        # Cek log pemulihan tercatat
        logs = self.rt.pg.query(
            "SELECT message FROM task_logs WHERE task_id = %s ORDER BY created_at, id",
            task_id,
        )
        self.assertTrue(
            any("recovered after lease expiration" in (r["message"] or "").lower() for r in logs),
            logs,
        )

        # Verifikasi fencing: update/insert memakai claim_token lama berdampak 0 baris
        stale_updated = self.rt.pg.scalar(
            "WITH u AS ("
            "  UPDATE tasks SET status='failed', output_result='{\"content\":\"basi\"}'::jsonb "
            "  WHERE id = %s AND status='running' AND claim_token = %s RETURNING id"
            ") SELECT COUNT(*) FROM u",
            task_id,
            old_claim_token,
        )
        self.assertEqual(stale_updated, "0")

        # Verifikasi deduplikasi api_usage per (task_id, claim_token, step_seq)
        usage_rows = self.rt.pg.query(
            "SELECT id, claim_token, step_seq FROM api_usage WHERE task_id = %s",
            task_id,
        )
        self.assertEqual(len(usage_rows), 1)
        dup_claim = usage_rows[0]["claim_token"]
        dup_seq = int(usage_rows[0]["step_seq"] or "0")
        self.rt.pg.execute(
            "INSERT INTO api_usage (division_id, agent_id, task_id, provider_id, input_tokens, output_tokens, estimated_cost_usd, latency_ms, claim_token, step_seq) "
            "VALUES (%s, %s, %s, %s, 999, 999, 9.99, 1, %s, %s) ON CONFLICT DO NOTHING",
            self.div["id"],
            agent["id"],
            task_id,
            self.prov["id"],
            dup_claim,
            dup_seq,
        )
        after_dup = self.rt.pg.scalar("SELECT COUNT(*) FROM api_usage WHERE task_id = %s", task_id)
        self.assertEqual(after_dup, "1")

    def test_uncertain_external_execution_stops_retry_and_requires_reconciliation(self) -> None:
        agent = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "UncertainWebhookAgent",
            allowed_tools=["webhook_post"],
        )
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "webhook_post",
                        "arguments": {
                            "url": self.rt.mock_webhook.url("/once-only"),
                            "payload": {"tx": "T02-RECONCILE"},
                        },
                    }
                )
            }
        )
        w1 = self.rt.spawn_worker("qa-uncertain-1", lease_seconds=5)
        task_id = self._enqueue_cmd(agent["id"], "Eksekusi aksi eksternal yang rentan crash")
        row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        proposal_id = json.loads(row["output_result"])["pending_action"]["proposal_id"]

        # Webhook menahan respons sampai worker 1 dimatikan saat status proposal sudah 'executing'
        webhook_hit = threading.Event()
        webhook_gate = threading.Event()
        self.rt.mock_webhook.enqueue(
            {"on_receive": webhook_hit, "wait_event": webhook_gate, "wait_timeout": 20.0}
        )

        appr = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve", "proposal_id": proposal_id},
        )
        self.assertEqual(appr.status, 200, appr.text)

        self.assertTrue(webhook_hit.wait(timeout=15.0), "Webhook tidak pernah diterima saat executing")
        prop_status = self.rt.pg.scalar(
            "SELECT status FROM action_proposals WHERE id = %s",
            proposal_id,
        )
        self.assertEqual(prop_status, "executing")

        # Matikan paksa worker 1 sebelum sempat mencatat hasil webhook
        w1.stop(hard=True)
        webhook_gate.set()

        # Worker pengganti memulihkan task dan HARUS menghentikan eksekusi ulang
        self.rt.spawn_worker("qa-uncertain-2", lease_seconds=5)
        failed = self.rt.wait_for_task_status(task_id, "failed", timeout=20.0)
        self.assertEqual(
            self.rt.mock_webhook.call_count,
            1,
            "Efek eksternal yang tidak pasti tidak boleh dikirim ulang",
        )
        final_prop_status = self.rt.pg.scalar(
            "SELECT status FROM action_proposals WHERE id = %s",
            proposal_id,
        )
        self.assertEqual(final_prop_status, "reconcile_required")
        out = json.loads(failed["output_result"])
        self.assertTrue(out.get("reconcile_required"), out)
