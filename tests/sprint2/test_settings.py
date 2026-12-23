"""QA suite for Settings Contract, Task/Message Separation, Unicode & DB Integrity (T04, T06)."""

from __future__ import annotations

import json
import unittest
import uuid

from fixtures.harness import get_runtime
from fixtures.pg import PgError


class TestSettingsAndDataIntegrity(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.rt.mock_llm.reset()
        self.prov = self.rt.create_provider("Integrity")
        self.div = self.rt.create_division("Div-Integrity")

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def test_settings_aliases_and_masked_token_preservation(self) -> None:
        url1 = f"{self.rt.mock_webhook.base_url}/notif-alias-1"
        r1 = self.rt.admin_client.put("/settings", {"notification_webhook_url": url1})
        self.assertEqual(r1.status, 200, r1.text)
        self.assertEqual(r1.json_data["notification_webhook_url"], url1)
        self.assertEqual(r1.json_data["notify_webhook_url"], url1)

        url2 = f"{self.rt.mock_webhook.base_url}/notif-alias-2"
        r2 = self.rt.admin_client.put("/settings", {"notify_webhook_url": url2})
        self.assertEqual(r2.status, 200, r2.text)
        self.assertEqual(r2.json_data["notification_webhook_url"], url2)
        self.assertEqual(r2.json_data["notify_webhook_url"], url2)

        # Simpan telegram bot token sintetis -> tersimpan terenkripsi & tampil tersamar
        synthetic_bot_token = "123456:SYNTHETIC_QA_TOKEN_9876"
        r3 = self.rt.admin_client.put(
            "/settings",
            {"telegram_bot_token": synthetic_bot_token, "telegram_chat_id": "qa-chat-001"},
        )
        self.assertEqual(r3.status, 200, r3.text)
        self.assertTrue(r3.json_data["has_telegram_bot_token"])
        self.assertEqual(r3.json_data["telegram_bot_token_masked"], "••••9876")
        self.assertEqual(r3.json_data["telegram_bot_token"], "••••9876")
        self.assertNotIn(synthetic_bot_token, r3.text)

        raw_db_val = self.rt.pg.scalar("SELECT value FROM settings WHERE key = 'telegram_bot_token'")
        self.assertIsNotNone(raw_db_val)
        self.assertTrue(raw_db_val.startswith("enc:v1:"), raw_db_val)
        self.assertNotIn(synthetic_bot_token, raw_db_val)

        # PUT tanpa token atau dengan nilai mask tidak menimpa token
        r4 = self.rt.admin_client.put(
            "/settings",
            {"telegram_bot_token": "••••9876", "telegram_chat_id": "qa-chat-002"},
        )
        self.assertEqual(r4.status, 200, r4.text)
        self.assertTrue(r4.json_data["has_telegram_bot_token"])
        self.assertEqual(r4.json_data["telegram_bot_token_masked"], "••••9876")
        self.assertEqual(r4.json_data["telegram_chat_id"], "qa-chat-002")

        # Null eksplisit menghapus token
        r5 = self.rt.admin_client.put("/settings", {"telegram_bot_token": None, "telegram_chat_id": None})
        self.assertEqual(r5.status, 200, r5.text)
        self.assertFalse(r5.json_data["has_telegram_bot_token"])
        self.assertIsNone(r5.json_data["telegram_bot_token_masked"])

        # URL webhook tidak valid ditolak 400 dengan format {"error": ..., "code": ...}
        bad = self.rt.admin_client.put("/settings", {"notification_webhook_url": "javascript:alert(1)"})
        self.assertEqual(bad.status, 400, bad.text)
        self.assertIsNotNone(bad.error_message)
        self.assertIsNotNone(bad.error_code)

    def test_task_vs_message_contract_separation(self) -> None:
        agent = self.rt.create_agent(self.div["id"], self.prov["id"], "ContractAgent")
        cmd = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": agent["id"], "instruction": "Cek kontrak Task vs Message"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd.status, 200, cmd.text)
        task_obj = cmd.json_data
        self.assertIn("id", task_obj)
        self.assertNotIn("task_id", task_obj)
        self.assertNotIn("logs", task_obj)

        msgs = self.rt.admin_client.get(f"/divisions/{self.div['id']}/messages")
        self.assertEqual(msgs.status, 200, msgs.text)
        msg_obj = next(m for m in msgs.json_data if m["task_id"] == task_obj["id"])
        self.assertEqual(msg_obj["agent_name"], agent["name"])
        self.assertIsInstance(msg_obj["logs"], list)

    def test_unicode_indonesian_arabic_emoji_and_newlines_end_to_end(self) -> None:
        agent_b = self.rt.create_agent(self.div["id"], self.prov["id"], "UnicodeB")
        agent_a = self.rt.create_agent(
            self.div["id"],
            self.prov["id"],
            "UnicodeA",
            next_agent_id=agent_b["id"],
        )

        unicode_instruction = "Analisis konten 🇮🇩\nمرحبا بالعالم — تجربة\nTarget: 🚀🎉✨ Café"
        unicode_reply_a = "Ringkasan A: café ☕\nالنتيجة العربية ممتازة 🌟\nSiap diteruskan 👍"
        unicode_reply_b = "Ringkasan B selesai 🏁"

        self.rt.mock_llm.enqueue(
            {"content": json.dumps({"final": unicode_reply_a}, ensure_ascii=False)},
            {"content": json.dumps({"final": unicode_reply_b}, ensure_ascii=False)},
        )
        self.rt.spawn_worker("qa-unicode", lease_seconds=6)

        cmd = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": agent_a["id"], "instruction": unicode_instruction},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd.status, 200, cmd.text)
        task_a_id = self.rt.track_task(cmd.json_data["id"])
        self.assertEqual(cmd.json_data["instruction"], unicode_instruction)

        self.rt.wait_for_task_status(task_a_id, "waiting_approval", timeout=20.0)
        msgs = self.rt.admin_client.get(f"/divisions/{self.div['id']}/messages")
        msg_a = next(m for m in msgs.json_data if m["task_id"] == task_a_id)
        self.assertEqual(msg_a["instruction"], unicode_instruction)
        self.assertEqual(msg_a["output_result"]["content"], unicode_reply_a)

        # Approve task A -> memicu child task B dengan instruksi Unicode yang tetap utuh
        appr = self.rt.admin_client.post(f"/tasks/{task_a_id}/action", {"action": "approve"})
        self.assertEqual(appr.status, 200, appr.text)

        child_rows = self.rt.pg.query(
            "SELECT id, instruction FROM tasks WHERE parent_task_id = %s",
            task_a_id,
        )
        self.assertEqual(len(child_rows), 1)
        child_id = self.rt.track_task(child_rows[0]["id"])
        self.assertEqual(child_rows[0]["instruction"], unicode_reply_a)

        self.rt.wait_for_task_status(child_id, "waiting_approval", timeout=20.0)
        # Pastikan prompt yang diterima Mock LLM untuk agent B juga mengandung Unicode utuh
        self.assertGreaterEqual(self.rt.mock_llm.call_count, 2)
        second_prompt = self.rt.mock_llm.requests[1]["body"]["messages"][1]["content"]
        self.assertIn("النتيجة العربية ممتازة 🌟", second_prompt)

    def test_action_proposal_immutability_trigger_and_long_text_limits(self) -> None:
        agent = self.rt.create_agent(self.div["id"], self.prov["id"], "ImmutAgent")
        cmd = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": agent["id"], "instruction": "Uji trigger imutabilitas"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd.status, 200)
        task_id = self.rt.track_task(cmd.json_data["id"])

        prop_id = self.rt.pg.scalar(
            "INSERT INTO action_proposals (task_id, proposal_version, tool_name, arguments_snapshot, artifact_refs, target_label, summary, status) "
            "VALUES (%s, 1, 'webhook_post', '{\"url\":\"http://127.0.0.1/a\"}'::jsonb, '[]'::jsonb, 'Target A', 'Summary A', 'pending') "
            "RETURNING id",
            task_id,
        )
        self.assertIsNotNone(prop_id)

        with self.assertRaises(PgError) as ctx:
            self.rt.pg.execute(
                "UPDATE action_proposals SET summary = 'Summary Dimodifikasi' WHERE id = %s",
                prop_id,
            )
        self.assertIn("immutable", str(ctx.exception).lower())

        # Transisi status tetap diizinkan
        self.rt.pg.execute("UPDATE action_proposals SET status = 'rejected' WHERE id = %s", prop_id)
        self.assertEqual(self.rt.pg.scalar("SELECT status FROM action_proposals WHERE id = %s", prop_id), "rejected")

        # Uji batas panjang dokumen knowledge (50.001 ditolak 400, panjang UTF-8 emoji valid diterima)
        too_long = "a" * 50001
        r_over = self.rt.admin_client.post(
            f"/knowledge/{self.div['id']}",
            {"title": "Dokumen Terlalu Panjang", "body": too_long},
        )
        self.assertEqual(r_over.status, 400, r_over.text)

        long_unicode = ("Berita 🚀 مرحبا " * 500).strip()
        r_ok = self.rt.admin_client.post(
            f"/knowledge/{self.div['id']}",
            {"title": "Dokumen Panjang Valid 📝", "body": long_unicode},
        )
        self.assertEqual(r_ok.status, 200, r_ok.text)
