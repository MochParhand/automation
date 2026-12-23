"""QA suite for Authentication, Session Lifecycle, RBAC & Secret Non-Disclosure (T09)."""

from __future__ import annotations

import json
import unittest
import uuid

from fixtures.harness import get_runtime


class TestAuthAndRbac(unittest.TestCase):
    def setUp(self) -> None:
        self.rt = get_runtime()
        self.prov = self.rt.create_provider("AuthProv", api_key="sk-qa-auth-secret-XYZ123")
        self.div = self.rt.create_division("Div-Auth")
        self.agent = self.rt.create_agent(self.div["id"], self.prov["id"], "AuthAgent")

    def tearDown(self) -> None:
        self.rt.cleanup_fixtures()

    def test_anonymous_and_invalid_tokens_return_401(self) -> None:
        anon = self.rt.anon_client()
        for route in ("/health", "/divisions", "/agents", "/settings", "/users", "/activity"):
            resp = anon.get(route)
            self.assertEqual(resp.status, 401, f"GET {route} anon: {resp.text}")

        bad_bearer = self.rt.anon_client().with_token("token-tidak-valid-sama-sekali")
        self.assertEqual(bad_bearer.get("/health").status, 401)

        bad_login = anon.post(
            "/auth/login",
            {"email": "qa-admin@example.invalid", "password": "wrong-password-123"},
        )
        self.assertEqual(bad_login.status, 401)

    def test_login_session_me_health_and_logout_revocation(self) -> None:
        _, member_client = self.rt.create_user_and_client(
            f"member-{uuid.uuid4().hex[:6]}@example.invalid",
            "MemberPass-2026!",
            "member",
        )
        me = member_client.get("/auth/me")
        self.assertEqual(me.status, 200, me.text)
        self.assertEqual(me.json_data["role"], "member")

        health = member_client.get("/health")
        self.assertEqual(health.status, 200)
        self.assertEqual(health.json_data, {"status": "ok", "db": "connected"})

        logout = member_client.post("/auth/logout")
        self.assertEqual(logout.status, 200)
        # Sesi yang sudah logout langsung ditolak 401
        self.assertEqual(member_client.get("/health").status, 401)

    def test_rbac_viewer_member_admin_matrix(self) -> None:
        _, viewer = self.rt.create_user_and_client(
            f"viewer-{uuid.uuid4().hex[:6]}@example.invalid",
            "ViewerPass-2026!",
            "viewer",
        )
        _, member = self.rt.create_user_and_client(
            f"member-{uuid.uuid4().hex[:6]}@example.invalid",
            "MemberPass-2026!",
            "member",
        )

        # Viewer boleh membaca rute aman, ditolak 403 pada rute sensitif & semua mutasi
        for read_route in ("/health", "/divisions", "/agents", f"/divisions/{self.div['id']}/messages", "/usage/summary"):
            self.assertEqual(viewer.get(read_route).status, 200, read_route)

        self.assertEqual(viewer.get("/settings").status, 403)
        self.assertEqual(viewer.get("/users").status, 403)
        self.assertEqual(viewer.get("/activity").status, 403)
        self.assertEqual(viewer.get("/providers").status, 403)
        self.assertEqual(
            viewer.post(
                f"/divisions/{self.div['id']}/commands",
                {"agent_id": self.agent["id"], "instruction": "Viewer coba kirim"},
                extra_headers={"Idempotency-Key": str(uuid.uuid4())},
            ).status,
            403,
        )

        # Member boleh mengirim command dan melakukan action tugas (jika waiting_approval)
        cmd = member.post(
            f"/divisions/{self.div['id']}/commands",
            {"agent_id": self.agent["id"], "instruction": "Member kirim perintah"},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        self.assertEqual(cmd.status, 200, cmd.text)
        task_id = self.rt.track_task(cmd.json_data["id"])

        # Set task waiting_approval lalu uji viewer ditolak 403 dan member boleh approve
        self.rt.pg.execute(
            "UPDATE tasks SET status='waiting_approval', output_result='{\"content\":\"hasil member\"}'::jsonb WHERE id = %s",
            task_id,
        )
        self.assertEqual(
            viewer.post(f"/tasks/{task_id}/action", {"action": "approve"}).status,
            403,
        )

        # Member tetap ditolak 403 untuk Settings, Users, Providers, Budget, Activity, Knowledge
        self.assertEqual(member.get("/settings").status, 403)
        self.assertEqual(member.put("/settings", {"telegram_chat_id": "123"}).status, 403)
        self.assertEqual(member.get("/users").status, 403)
        self.assertEqual(member.get("/providers").status, 403)
        self.assertEqual(member.put(f"/divisions/{self.div['id']}/budget", {"monthly_budget_usd": 50}).status, 403)
        self.assertEqual(member.get("/activity").status, 403)
        self.assertEqual(member.post(f"/knowledge/{self.div['id']}", {"title": "Doc", "body": "Body"}).status, 403)

        ok_act = member.post(f"/tasks/{task_id}/action", {"action": "approve"})
        self.assertEqual(ok_act.status, 200, ok_act.text)
        self.assertEqual(ok_act.json_data["status"], "approved")

        # Admin boleh mengakses Settings, Users, Activity, dan Budget
        self.assertEqual(self.rt.admin_client.get("/settings").status, 200)
        self.assertEqual(self.rt.admin_client.get("/users").status, 200)
        self.assertEqual(self.rt.admin_client.get("/activity").status, 200)
        self.assertEqual(
            self.rt.admin_client.put(f"/divisions/{self.div['id']}/budget", {"monthly_budget_usd": 75.0}).status,
            200,
        )

    def test_user_update_revokes_sessions_and_responses_never_expose_secrets(self) -> None:
        user, user_client = self.rt.create_user_and_client(
            f"revoke-{uuid.uuid4().hex[:6]}@example.invalid",
            "RevokePass-2026!",
            "member",
        )
        self.assertEqual(user_client.get("/health").status, 200)

        # Admin mengubah role user -> semua sesi aktif user tersebut dicabut
        upd = self.rt.admin_client.patch(f"/users/{user['id']}", {"role": "viewer"})
        self.assertEqual(upd.status, 200, upd.text)
        self.assertEqual(user_client.get("/health").status, 401)

        # Pastikan respons /providers, /settings, dan /users tidak mengandung secret mentah
        provs = self.rt.admin_client.get("/providers")
        self.assertEqual(provs.status, 200)
        self.assertNotIn("sk-qa-auth-secret-XYZ123", provs.text)
        self.assertNotIn(self.rt.config.secret_encryption_key, provs.text)
        self.assertNotIn(self.rt.config.api_token, provs.text)

        users_resp = self.rt.admin_client.get("/users")
        self.assertEqual(users_resp.status, 200)
        self.assertNotIn("password_hash", users_resp.text)
        self.assertNotIn("salt", users_resp.text)
