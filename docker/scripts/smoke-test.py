"""Exercise the API and worker in a fresh, isolated test Compose project."""
import json
import os
import secrets
import subprocess
import sys
import time
import uuid
from urllib.error import HTTPError
from urllib.request import Request, urlopen

MARKER = "Artefak uji Sprint 2 🚀"
STACK = [
    "docker", "compose", "-p", sys.argv[1], "-f", "docker/docker-compose.test.yml",
]
BASE = f"http://127.0.0.1:{os.environ.get('TEST_API_PORT', '13001')}/api/v1"
headers = {}


def request(path, body=None, extra_headers=None, raw=False):
    data = None if body is None else json.dumps(body).encode()
    with urlopen(Request(BASE + path, data, {
        "Content-Type": "application/json", **headers, **(extra_headers or {})
    }), timeout=10) as response:
        return response.read() if raw else json.load(response)


def check_worker():
    # This listener lives in the worker's loopback network namespace.
    mock = """
from http.server import BaseHTTPRequestHandler, HTTPServer
import json

class Mock(BaseHTTPRequestHandler):
    calls = 0

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        Mock.calls += 1
        result = ({"tool_calls": [{"tool": "workspace_write_file",
                   "arguments": {"path": "smoke.txt", "content": "Artefak uji Sprint 2 🚀"}}]}
                  if Mock.calls == 1 else {"final": "Artefak siap"})
        body = json.dumps({"choices": [{"message": {"content": json.dumps(result)}}],
                           "usage": {"prompt_tokens": 5, "completion_tokens": 3}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

with HTTPServer(("127.0.0.1", 18089), Mock) as server:
    server.timeout = 60
    print("mock ready", flush=True)
    for _ in range(2):
        server.handle_request()
"""
    with subprocess.Popen(STACK + ["exec", "-T", "worker", "python3", "-c", mock],
                          stdout=subprocess.PIPE, text=True) as process:
        try:
            assert process.stdout.readline().strip() == "mock ready"
            provider = request("/providers", {
                "name": "Smoke mock", "adapter_type": "openai_compatible",
                "base_url": "http://127.0.0.1:18089", "model_name": "smoke-mock",
            })
            division = request("/divisions", {"name": "Smoke test"})["id"]
            agent = request("/agents", {
                "division_id": division, "name": "Smoke test", "role": "ops",
                "system_prompt": "Uji artefak lokal", "primary_provider_id": provider["id"],
                "allowed_tools": ["workspace_write_file"],
            })
            path = f"/divisions/{division}/commands"
            body = {"agent_id": agent["id"], "instruction": "Buat artefak uji"}
            key = {"Idempotency-Key": str(uuid.uuid4())}
            task = request(path, body, key)["id"]
            assert request(path, body, key)["id"] == task
            for _ in range(25):
                messages = request(f"/divisions/{division}/messages")
                result = next(item for item in messages if item["task_id"] == task)
                if result["status"] == "waiting_approval":
                    break
                assert result["status"] in ("queued", "running"), result["status"]
                time.sleep(1)
            else:
                raise AssertionError("Worker belum menyelesaikan task uji")

            assert process.wait(timeout=10) == 0
            data = request(f"/tasks/{task}/artifacts/smoke.txt", raw=True)
            assert data.decode() == MARKER
            assert request(f"/tasks/{task}/action", {"action": "approve"})["status"] == "approved"
            print("PASS worker claim, idempotency, approval dan artefak bersama API/worker")
        finally:
            if process.poll() is None:
                process.terminate()


def main():
    assert request("/auth/setup")["needs_setup"] is True
    try:
        request("/health")
    except HTTPError as error:
        assert error.code == 401
    else:
        raise AssertionError("Health anonim harus ditolak")

    session = request("/auth/setup", {
        "token": os.environ["TEST_API_TOKEN"],
        "email": "ci-smoke@example.invalid",
        "password": secrets.token_hex(24),
    })
    headers["Authorization"] = "Bearer " + session["token"]
    assert request("/health") == {"status": "ok", "db": "connected"}
    assert isinstance(request("/activity"), list)
    print("PASS health API dengan sesi dan PostgreSQL")
    check_worker()


if __name__ == "__main__":
    main()
