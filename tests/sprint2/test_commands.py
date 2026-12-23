"""QA suite for Command Idempotency (T03)."""

from __future__ import annotations

import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor

from fixtures.harness import get_runtime


class TestCommandIdempotency(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.prov = self.rt.create_provider("Idemp")
        self.div = self.rt.create_division("Div-Idemp")
        self.agent = self.rt.create_agent(self.div["id"], self.prov["id"], "IdempAgent")

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def test_normal_command_without_idempotency_key_legacy_compat(self) -> None:
        payload = {"agent_id": self.agent["id"], "instruction": "Perintah normal 1"}
        r1 = self.rt.admin_client.post(f"/divisions/{self.div['id']}/commands", payload)
        r2 = self.rt.admin_client.post(f"/divisions/{self.div['id']}/commands", payload)
        self.assertEqual(r1.status, 200, r1.text)
        self.assertEqual(r2.status, 200, r2.text)
        self.assertNotEqual(r1.json_data["id"], r2.json_data["id"])

    def test_identical_replay_returns_same_task_without_duplicates(self) -> None:
        key = str(uuid.uuid4())
        payload = {
            "agent_id": self.agent["id"],
            "instruction": "Proses replay identik",
            "input_payload": {"topik": "ai", "prioritas": 1},
        }
        r1 = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            payload,
            extra_headers={"Idempotency-Key": key},
        )
        r2 = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            payload,
            extra_headers={"Idempotency-Key": key},
        )
        self.assertEqual(r1.status, 200, r1.text)
        self.assertEqual(r2.status, 200, r2.text)
        self.assertEqual(r1.json_data["id"], r2.json_data["id"])

        count = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE division_id = %s",
            self.div["id"],
        )
        self.assertEqual(count, "1")
        idem_count = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM command_idempotency WHERE division_id = %s AND idempotency_key = %s",
            self.div["id"],
            key,
        )
        self.assertEqual(idem_count, "1")

    def test_concurrent_requests_same_key_and_semantic_payload(self) -> None:
        key = str(uuid.uuid4())
        p1 = {
            "agent_id": self.agent["id"],
            "instruction": "Konkuren idempoten",
            "input_payload": {"alpha": 1, "beta": {"x": 10, "y": 20}},
        }
        # Same JSON value with reversed key insertion order inside nested object
        raw_p2 = (
            '{"instruction":"Konkuren idempoten","agent_id":"'
            + self.agent["id"]
            + '","input_payload":{"beta":{"y":20,"x":10},"alpha":1}}'
        ).encode("utf-8")

        def send(idx: int):
            if idx % 2 == 0:
                return self.rt.admin_client.post(
                    f"/divisions/{self.div['id']}/commands",
                    p1,
                    extra_headers={"Idempotency-Key": key},
                )
            return self.rt.admin_client.request(
                "POST",
                f"/divisions/{self.div['id']}/commands",
                raw_body=raw_p2,
                extra_headers={"Idempotency-Key": key, "Content-Type": "application/json"},
            )

        with ThreadPoolExecutor(max_workers=6) as pool:
            responses = list(pool.map(send, range(6)))

        for resp in responses:
            self.assertEqual(resp.status, 200, resp.text)
        task_ids = {resp.json_data["id"] for resp in responses}
        self.assertEqual(len(task_ids), 1)
        count = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE division_id = %s",
            self.div["id"],
        )
        self.assertEqual(count, "1")

    def test_same_key_different_payload_returns_409_conflict(self) -> None:
        key = str(uuid.uuid4())
        agent_2 = self.rt.create_agent(self.div["id"], self.prov["id"], "IdempAgent2")

        first = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": self.agent["id"], "instruction": "Instruksi A", "input_payload": {"n": 1}},
            extra_headers={"Idempotency-Key": key},
        )
        self.assertEqual(first.status, 200, first.text)

        conflicts = [
            {"agent_id": self.agent["id"], "instruction": "Instruksi B", "input_payload": {"n": 1}},
            {"agent_id": agent_2["id"], "instruction": "Instruksi A", "input_payload": {"n": 1}},
            {"agent_id": self.agent["id"], "instruction": "Instruksi A", "input_payload": {"n": 2}},
        ]
        for body in conflicts:
            resp = self.rt.admin_client.post(
                f"/divisions/{self.div['id']}/commands",
                body,
                extra_headers={"Idempotency-Key": key},
            )
            self.assertEqual(resp.status, 409, resp.text)
            self.assertEqual(resp.error_code, "IDEMPOTENCY_CONFLICT", resp.text)

        count = self.rt.pg.scalar(
            "SELECT COUNT(*) FROM tasks WHERE division_id = %s",
            self.div["id"],
        )
        self.assertEqual(count, "1")

    def test_invalid_idempotency_key_returns_400(self) -> None:
        payload = {"agent_id": self.agent["id"], "instruction": "Uji key invalid"}
        uuid_v1 = "11111111-1111-1111-8111-111111111111"
        for bad_key in ("bukan-uuid", "", uuid_v1):
            resp = self.rt.admin_client.post(
                f"/divisions/{self.div['id']}/commands",
                payload,
                extra_headers={"Idempotency-Key": bad_key},
            )
            self.assertEqual(resp.status, 400, f"key={bad_key!r}: {resp.text}")
            self.assertEqual(resp.error_code, "INVALID_IDEMPOTENCY_KEY", resp.text)

    def test_same_key_in_two_divisions_creates_two_distinct_tasks(self) -> None:
        div2 = self.rt.create_division("Div-Idemp2")
        agent2 = self.rt.create_agent(div2["id"], self.prov["id"], "AgentDiv2")
        shared_key = str(uuid.uuid4())

        r1 = self.rt.admin_client.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": self.agent["id"], "instruction": "Div 1"},
            extra_headers={"Idempotency-Key": shared_key},
        )
        r2 = self.rt.admin_client.post(
            f"/divisions/{div2['id']}/commands",
            {"agent_id": agent2["id"], "instruction": "Div 2"},
            extra_headers={"Idempotency-Key": shared_key},
        )
        self.assertEqual(r1.status, 200, r1.text)
        self.assertEqual(r2.status, 200, r2.text)
        self.assertNotEqual(r1.json_data["id"], r2.json_data["id"])

    def test_cors_preflight_allows_idempotency_key_header(self) -> None:
        resp = self.rt.anon_client().request(
            "OPTIONS",
            f"/divisions/{self.div['id']}/commands",
            extra_headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type,idempotency-key",
            },
        )
        self.assertIn(resp.status, (200, 204), resp.text)
        allow_headers = resp.headers.get("access-control-allow-headers", "").lower()
        self.assertIn("idempotency-key", allow_headers)
