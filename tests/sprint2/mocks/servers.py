"""Multi-threaded loopback mock servers for LLM providers, webhooks, and HTTP summary targets."""

from __future__ import annotations

import json
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from typing import Any, Callable


class _ThreadingHttpServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request, client_address) -> None:
        # Abaikan error putus koneksi klien saat worker uji dimatikan paksa
        return


class MockLlmServer:
    """Programmable local loopback mock LLM server for OpenAI/Gemini/Claude adapters."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rules: deque[dict[str, Any] | Callable[[dict[str, Any]], dict[str, Any]]] = deque()
        self._default_rule: dict[str, Any] = {
            "content": "OK mock response",
            "input_tokens": 10,
            "output_tokens": 5,
        }
        self.requests: list[dict[str, Any]] = []
        self.called_events: list[threading.Event] = []
        server_ref = self

        class _Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(length) if length > 0 else b""
                try:
                    parsed = json.loads(raw.decode("utf-8")) if raw else {}
                except Exception:
                    parsed = {"_raw": raw.decode("utf-8", errors="replace")}

                req_record = {
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": parsed,
                    "timestamp": time.monotonic(),
                }

                with server_ref._lock:
                    server_ref.requests.append(req_record)
                    rule_or_fn = server_ref._rules.popleft() if server_ref._rules else dict(server_ref._default_rule)
                    events_to_set = list(server_ref.called_events)
                    server_ref.called_events.clear()

                for ev in events_to_set:
                    ev.set()

                rule = rule_or_fn(req_record) if callable(rule_or_fn) else dict(rule_or_fn)

                if rule.get("on_receive"):
                    rule["on_receive"].set()
                gate: threading.Event | None = rule.get("wait_event")
                if gate is not None:
                    gate.wait(timeout=float(rule.get("wait_timeout", 30.0)))

                delay = float(rule.get("delay_sec", 0.0) or 0.0)
                if delay > 0:
                    stop_early: threading.Event | None = rule.get("abort_delay_event")
                    if stop_early is not None:
                        stop_early.wait(timeout=delay)
                    else:
                        time.sleep(delay)

                status = int(rule.get("status", 200))
                if "raw_body" in rule:
                    out_bytes = str(rule["raw_body"]).encode("utf-8")
                elif "json_body" in rule:
                    out_bytes = json.dumps(rule["json_body"], ensure_ascii=False).encode("utf-8")
                elif status != 200:
                    err_payload = {"error": {"message": rule.get("error", f"mock HTTP {status}"), "code": "mock_error"}}
                    out_bytes = json.dumps(err_payload, ensure_ascii=False).encode("utf-8")
                else:
                    content = rule.get("content", "OK")
                    in_tok = int(rule.get("input_tokens", 12))
                    out_tok = int(rule.get("output_tokens", 6))
                    if "/interactions" in self.path:
                        payload = {
                            "id": "mock_interaction_1",
                            "status": "completed",
                            "steps": [
                                {"type": "thought", "signature": "mock"},
                                {"type": "model_output", "content": [{"type": "text", "text": content}]},
                            ],
                            "usage": {
                                "total_input_tokens": in_tok,
                                "total_output_tokens": out_tok,
                            },
                        }
                    elif ":generateContent" in self.path:
                        payload = {
                            "candidates": [{"content": {"parts": [{"text": content}]}}],
                            "usageMetadata": {
                                "promptTokenCount": in_tok,
                                "candidatesTokenCount": out_tok,
                            },
                        }
                    elif "/messages" in self.path:
                        payload = {
                            "content": [{"type": "text", "text": content}],
                            "usage": {"input_tokens": in_tok, "output_tokens": out_tok},
                        }
                    else:
                        payload = {
                            "choices": [{"message": {"content": content}}],
                            "usage": {"prompt_tokens": in_tok, "completion_tokens": out_tok},
                        }
                    out_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")

                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(out_bytes)))
                    self.end_headers()
                    self.wfile.write(out_bytes)
                except OSError:
                    # Client disconnected / process killed during slow call.
                    pass

        self._server = _ThreadingHttpServer(("127.0.0.1", 0), _Handler)
        self.port = int(self._server.server_address[1])
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def reset(self, default_content: str = "OK mock response") -> None:
        with self._lock:
            self._rules.clear()
            self.requests.clear()
            self.called_events.clear()
            self._default_rule = {
                "content": default_content,
                "input_tokens": 10,
                "output_tokens": 5,
            }

    def enqueue(self, *rules: dict[str, Any] | Callable[[dict[str, Any]], dict[str, Any]]) -> None:
        with self._lock:
            for rule in rules:
                self._rules.append(rule)

    def wait_for_calls(self, count: int, timeout: float = 15.0) -> list[dict[str, Any]]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._lock:
                if len(self.requests) >= count:
                    return list(self.requests)
            time.sleep(0.05)
        raise TimeoutError(f"MockLlmServer hanya menerima {len(self.requests)}/{count} panggilan dalam {timeout}s")

    @property
    def call_count(self) -> int:
        with self._lock:
            return len(self.requests)

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class MockWebhookServer:
    """Loopback webhook receiver recording all delivered payloads and headers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rules: deque[dict[str, Any]] = deque()
        self.requests: list[dict[str, Any]] = []
        server_ref = self

        class _Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(length) if length > 0 else b""
                try:
                    parsed = json.loads(raw.decode("utf-8")) if raw else None
                except Exception:
                    parsed = None

                record = {
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "raw": raw.decode("utf-8", errors="replace"),
                    "json": parsed,
                    "timestamp": time.monotonic(),
                }
                with server_ref._lock:
                    server_ref.requests.append(record)
                    rule = server_ref._rules.popleft() if server_ref._rules else {}

                if rule.get("on_receive"):
                    rule["on_receive"].set()
                gate: threading.Event | None = rule.get("wait_event")
                if gate is not None:
                    gate.wait(timeout=float(rule.get("wait_timeout", 30.0)))

                delay = float(rule.get("delay_sec", 0.0) or 0.0)
                if delay > 0:
                    time.sleep(delay)

                status = int(rule.get("status", 200))
                body = json.dumps({"ok": status < 400, "received": True}).encode("utf-8")
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:
                    pass

        self._server = _ThreadingHttpServer(("127.0.0.1", 0), _Handler)
        self.port = int(self._server.server_address[1])
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def url(self, path: str = "/webhook") -> str:
        return f"{self.base_url}{path}"

    def reset(self) -> None:
        with self._lock:
            self._rules.clear()
            self.requests.clear()

    def enqueue(self, *rules: dict[str, Any]) -> None:
        with self._lock:
            for rule in rules:
                self._rules.append(rule)

    def wait_for_calls(self, count: int, timeout: float = 15.0) -> list[dict[str, Any]]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._lock:
                if len(self.requests) >= count:
                    return list(self.requests)
            time.sleep(0.05)
        raise TimeoutError(f"MockWebhookServer hanya menerima {len(self.requests)}/{count} panggilan dalam {timeout}s")

    @property
    def call_count(self) -> int:
        with self._lock:
            return len(self.requests)

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class MockStaticServer:
    """Loopback HTTP server serving synthetic text/HTML for http_get_summary checks."""

    def __init__(self, body_text: str = "Ringkasan uji lokal Sprint 2") -> None:
        self.body_text = body_text
        self.requests: list[str] = []
        server_ref = self

        class _Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                return

            def do_GET(self) -> None:
                server_ref.requests.append(self.path)
                body = server_ref.body_text.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self._server = _ThreadingHttpServer(("127.0.0.1", 0), _Handler)
        self.port = int(self._server.server_address[1])
        self.url = f"http://127.0.0.1:{self.port}/doc"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
