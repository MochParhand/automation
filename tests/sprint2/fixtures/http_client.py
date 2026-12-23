"""HTTP client wrapper for Sprint 2 QA integration tests."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen


@dataclass
class HttpResponse:
    status: int
    headers: dict[str, str]
    raw_body: bytes
    text: str
    json_data: Any
    error_message: str | None
    error_code: str | None


class ApiClient:
    """Thin HTTP client using Python stdlib urllib without printing tokens."""

    def __init__(self, base_url: str, token: str | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def with_token(self, token: str | None) -> "ApiClient":
        return ApiClient(self.base_url, token=token)

    def request(
        self,
        method: str,
        path: str,
        body: Any = None,
        extra_headers: dict[str, str] | None = None,
        raw_body: bytes | None = None,
        timeout: float = 15.0,
    ) -> HttpResponse:
        headers: dict[str, str] = {}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        data: bytes | None = raw_body
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        if extra_headers:
            headers.update(extra_headers)
        if data is not None and "Content-Type" not in headers:
            headers["Content-Type"] = "application/json"

        req = Request(self.base_url + path, data=data, headers=headers, method=method.upper())
        try:
            with urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                return _build_response(resp.status, resp_headers, raw)
        except HTTPError as err:
            raw = err.read() if err.fp else b""
            resp_headers = {k.lower(): v for k, v in (err.headers.items() if err.headers else [])}
            return _build_response(err.code, resp_headers, raw)

    def get(self, path: str, **kwargs: Any) -> HttpResponse:
        return self.request("GET", path, **kwargs)

    def post(self, path: str, body: Any = None, **kwargs: Any) -> HttpResponse:
        return self.request("POST", path, body=body, **kwargs)

    def patch(self, path: str, body: Any = None, **kwargs: Any) -> HttpResponse:
        return self.request("PATCH", path, body=body, **kwargs)

    def put(self, path: str, body: Any = None, **kwargs: Any) -> HttpResponse:
        return self.request("PUT", path, body=body, **kwargs)

    def delete(self, path: str, **kwargs: Any) -> HttpResponse:
        return self.request("DELETE", path, **kwargs)


def _build_response(status: int, headers: dict[str, str], raw: bytes) -> HttpResponse:
    text = raw.decode("utf-8", errors="replace")
    parsed: Any = None
    error_message: str | None = None
    error_code: str | None = None
    if text.strip():
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                error_message = parsed.get("error") if isinstance(parsed.get("error"), str) else None
                error_code = parsed.get("code") if isinstance(parsed.get("code"), str) else None
        except ValueError:
            parsed = None
    return HttpResponse(
        status=status,
        headers=headers,
        raw_body=raw,
        text=text,
        json_data=parsed,
        error_message=error_message,
        error_code=error_code,
    )
