"""QA suite for Approval System, Immutable Proposals, Double Approval & Chaining Gate (T01)."""

from __future__ import annotations

import json
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor

from fixtures.harness import get_runtime


class TestApprovalSystem(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.rt.mock_llm.reset()
        self.rt.mock_webhook.reset()
        self.prov = self.rt.create_provider("Appr")
        self.div = self.rt.create_division("Div-Appr")

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def _create_webhook_command(self, agent_id: str, instruction: str = "Kirim webhook uji") -> str:
        resp = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": agent_id, "instruction": instruction},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(resp.status, 200, resp.text)
        return self.rt.track_task(resp.json_data["id"])

    def test_webhook_held_before_approval_redacts_secrets_and_blocks_premature_chaining(self) -> None:
        child = self.rt.create_agent(self.div["id"], self.prov["id"], "ChildAfterFinal")
        parent = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "WebhookParent",
            allowed_tools=["webhook_post"],
            next_agent_id=child["id"],
        )

        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "webhook_post",
                        "arguments": {
                            "url": self.rt.mock_webhook.url("/order?token=SUPERSECRET_QUERY"),
                            "payload": {
                                "order_id": "ORD-101",
                                "api_key": "RAW_SECRET_KEY_VALUE",
                                "summary": "Kirim pesanan uji",
                            },
                        },
                    }
                )
            }
        )
        self.rt.spawn_worker("qa-appr-1", lease_seconds=6)
        task_id = self._create_webhook_command(parent["id"])

        row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        self.assertEqual(self.rt.mock_webhook.call_count, 0, "Webhook eksternal tidak boleh terpanggil sebelum approval")

        out = json.loads(row["output_result"])
        pending = out.get("pending_action")
        self.assertIsNotNone(pending, out)
        self.assertEqual(pending["tool"], "webhook_post")
        self.assertEqual(pending["version"], 1)
        proposal_id = pending["proposal_id"]

        # Pastikan secret mentah tidak bocor ke respons preview atau output_result
        serialized_out = json.dumps(out)
        self.assertNotIn("RAW_SECRET_KEY_VALUE", serialized_out)
        self.assertNotIn("SUPERSECRET_QUERY", serialized_out)
        self.assertIn("[REDACTED]", serialized_out)

        # Belum ada child task yang dibuat pada fase pending_action
        children_before = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE parent_task_id = %s",
            task_id,
        )
        self.assertEqual(children_before, "0")

        # Double approve paralel: 1 harus 200 (queued), 1 harus 409 (STALE_PROPOSAL / TASK_STATE_CONFLICT)
        def do_approve(_idx: int):
            return self.rt.admin_client.post(
                f"/tasks/{task_id}/action",
                {"action": "approve", "proposal_id": proposal_id},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            resps = list(pool.map(do_approve, range(2)))

        statuses = sorted(r.status for r in resps)
        self.assertEqual(statuses, [200, 409], [(r.status, r.text) for r in resps])
        for r in resps:
            if r.status == 409:
                self.assertIn(r.error_code, ("STALE_PROPOSAL", "TASK_STATE_CONFLICT"))

        # Tunggu worker mengeksekusi snapshot webhook satu kali dan kembali ke waiting_approval hasil akhir
        self.rt.mock_webhook.wait_for_calls(1, timeout=15.0)
        final_wait = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        self.assertEqual(self.rt.mock_webhook.call_count, 1)
        delivered = self.rt.mock_webhook.requests[0]["json"]
        self.assertEqual(delivered["order_id"], "ORD-101")
        self.assertEqual(delivered["api_key"], "RAW_SECRET_KEY_VALUE")

        final_out = json.loads(final_wait["output_result"])
        self.assertNotIn("pending_action", final_out)
        self.assertIn("executed_action", final_out)

        # Chaining masih belum berjalan sampai hasil akhir disetujui
        children_mid = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE parent_task_id = %s",
            task_id,
        )
        self.assertEqual(children_mid, "0")

        # Persetujuan hasil akhir memicu tepat 1 child task
        self.rt.mock_llm.enqueue({"content": json.dumps({"final": "Child selesai"})})
        final_approve = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve"},
        )
        self.assertEqual(final_approve.status, 200, final_approve.text)
        self.assertEqual(final_approve.json_data["status"], "approved")

        children_after = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE parent_task_id = %s",
            task_id,
        )
        self.assertEqual(children_after, "1")

        # Audit log mencatat 1 approve proposal
        audit_count = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM action_decision_audit WHERE proposal_id = %s AND decision = 'approve'",
            proposal_id,
        )
        self.assertEqual(audit_count, "1")

    def test_reject_proposal_executes_zero_calls_and_blocks_subsequent_approve(self) -> None:
        agent = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "WebhookRejectAgent",
            allowed_tools=["webhook_post"],
        )
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "webhook_post",
                        "arguments": {
                            "url": self.rt.mock_webhook.url("/reject-target"),
                            "payload": {"msg": "jangan kirim"},
                        },
                    }
                )
            }
        )
        self.rt.spawn_worker("qa-appr-reject", lease_seconds=6)
        task_id = self._create_webhook_command(agent["id"])
        row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        proposal_id = json.loads(row["output_result"])["pending_action"]["proposal_id"]

        rej = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "reject", "proposal_id": proposal_id, "feedback": "Dibatalkan QA"},
        )
        self.assertEqual(rej.status, 200, rej.text)
        self.assertEqual(rej.json_data["status"], "rejected")
        self.assertEqual(self.rt.mock_webhook.call_count, 0)

        # Coba approve proposal yang sudah ditolak -> 409 STALE_PROPOSAL
        late = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve", "proposal_id": proposal_id},
        )
        self.assertEqual(late.status, 409, late.text)
        self.assertEqual(late.error_code, "STALE_PROPOSAL")
        self.assertEqual(self.rt.mock_webhook.call_count, 0)

    def test_revise_supersedes_v1_and_stale_or_missing_proposal_id_rejected(self) -> None:
        agent = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "WebhookReviseAgent",
            allowed_tools=["webhook_post"],
        )
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "webhook_post",
                        "arguments": {
                            "url": self.rt.mock_webhook.url("/v1-old"),
                            "payload": {"version": 1},
                        },
                    }
                )
            },
            {
                "content": json.dumps(
                    {
                        "tool": "webhook_post",
                        "arguments": {
                            "url": self.rt.mock_webhook.url("/v2-new"),
                            "payload": {"version": 2},
                        },
                    }
                )
            },
        )
        self.rt.spawn_worker("qa-appr-revise", lease_seconds=6)
        task_id = self._create_webhook_command(agent["id"])

        row_v1 = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        p1 = json.loads(row_v1["output_result"])["pending_action"]["proposal_id"]

        # Revise tanpa feedback -> 400 FEEDBACK_REQUIRED
        bad_rev = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "revise", "proposal_id": p1},
        )
        self.assertEqual(bad_rev.status, 400, bad_rev.text)
        self.assertEqual(bad_rev.error_code, "FEEDBACK_REQUIRED")

        # Approve tanpa proposal_id atau proposal_id salah -> 409 STALE_PROPOSAL
        missing_pid = self.rt.admin_client.post(f"/tasks/{task_id}/action", {"action": "approve"})
        self.assertEqual(missing_pid.status, 409, missing_pid.text)
        self.assertEqual(missing_pid.error_code, "STALE_PROPOSAL")

        wrong_pid = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve", "proposal_id": str(uuid.uuid4())},
        )
        self.assertEqual(wrong_pid.status, 409, wrong_pid.text)
        self.assertEqual(wrong_pid.error_code, "STALE_PROPOSAL")

        # Revise valid -> v1 jadi superseded, v2 dibuat dengan versi 2
        rev = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "revise", "proposal_id": p1, "feedback": "Ubah ke endpoint v2"},
        )
        self.assertEqual(rev.status, 200, rev.text)
        self.assertEqual(rev.json_data["status"], "queued")

        row_v2 = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        pending_v2 = json.loads(row_v2["output_result"])["pending_action"]
        p2 = pending_v2["proposal_id"]
        self.assertNotEqual(p1, p2)
        self.assertEqual(pending_v2["version"], 2)
        self.assertEqual(self.rt.mock_webhook.call_count, 0)

        v1_status = self.rt.pg.scalar("SELECT status FROM action_proposals WHERE id = %s", p1)
        self.assertEqual(v1_status, "superseded")

        # Approve memakai p1 kedaluwarsa ditolak 409 STALE_PROPOSAL
        stale = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve", "proposal_id": p1},
        )
        self.assertEqual(stale.status, 409, stale.text)
        self.assertEqual(stale.error_code, "STALE_PROPOSAL")

        # Approve v2 mengeksekusi HANYA /v2-new
        ok_v2 = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "approve", "proposal_id": p2},
        )
        self.assertEqual(ok_v2.status, 200, ok_v2.text)
        self.rt.mock_webhook.wait_for_calls(1, timeout=15.0)
        self.assertEqual(self.rt.mock_webhook.call_count, 1)
        self.assertEqual(self.rt.mock_webhook.requests[0]["path"], "/v2-new")

        # Saat task sudah selesai / queued tidak dalam waiting_approval -> 409 TASK_STATE_CONFLICT
        self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=15.0)
        self.rt.admin_client.post(f"/tasks/{task_id}/action", {"action": "approve"})
        conflict = self.rt.admin_client.post(f"/tasks/{task_id}/action", {"action": "approve"})
        self.assertEqual(conflict.status, 409, conflict.text)
        self.assertEqual(conflict.error_code, "TASK_STATE_CONFLICT")

    def test_youtube_upload_held_before_upload_with_artifact_ref(self) -> None:
        agent = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "YouTubeGateAgent",
            allowed_tools=["workspace_write_file", "youtube_upload"],
        )
        self.rt.mock_llm.enqueue(
            {
                "content": json.dumps(
                    {
                        "tool": "workspace_write_file",
                        "arguments": {
                            "path": "demo.mp4",
                            "content": "SYNTHETIC_MP4_PLACEHOLDER_BYTES",
                        },
                    }
                )
            },
            {
                "content": json.dumps(
                    {
                        "tool": "youtube_upload",
                        "arguments": {
                            "filename": "demo.mp4",
                            "title": "Video Uji QA Tanpa Upload Nyata",
                            "privacy_status": "private",
                        },
                    }
                )
            },
        )
        self.rt.spawn_worker("qa-appr-yt", lease_seconds=6)
        task_id = self._create_webhook_command(agent["id"], "Siapkan unggahan YouTube uji")

        row = self.rt.wait_for_task_status(task_id, "waiting_approval", timeout=20.0)
        out = json.loads(row["output_result"])
        pending = out.get("pending_action")
        self.assertIsNotNone(pending, out)
        self.assertEqual(pending["tool"], "youtube_upload")

        refs = self.rt.pg.scalar(
            "SELECT artifact_refs::text FROM action_proposals WHERE id = %s",
            pending["proposal_id"],
        )
        parsed_refs = json.loads(refs or "[]")
        self.assertEqual(len(parsed_refs), 1)
        self.assertEqual(parsed_refs[0]["name"], "demo.mp4")
        self.assertGreater(parsed_refs[0]["size_bytes"], 0)
        self.assertEqual(len(parsed_refs[0]["sha256"]), 64)

        # Batalkan proposal sehingga tidak ada upaya upload ke layanan YouTube nyata
        rej = self.rt.admin_client.post(
            f"/tasks/{task_id}/action",
            {"action": "reject", "proposal_id": pending["proposal_id"], "feedback": "Cukup uji gate proposal"},
        )
        self.assertEqual(rej.status, 200, rej.text)
        self.assertEqual(rej.json_data["status"], "rejected")
