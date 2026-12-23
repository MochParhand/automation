"""Minimal dependency-free PostgreSQL v3 wire-protocol client (SimpleQuery + SCRAM-SHA-256)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import socket
import struct
import time
from typing import Any

from .config import DbInfo


class PgError(RuntimeError):
    """Raised on PostgreSQL protocol, authentication, or query errors."""


def _recv_exact(sock: socket.socket, count: int) -> bytes:
    buf = bytearray()
    while len(buf) < count:
        chunk = sock.recv(count - len(buf))
        if not chunk:
            raise PgError("Koneksi PostgreSQL tertutup secara tak terduga.")
        buf.extend(chunk)
    return bytes(buf)


def _read_message(sock: socket.socket) -> tuple[str, bytes]:
    header = _recv_exact(sock, 5)
    msg_type = chr(header[0])
    length = struct.unpack("!I", header[1:5])[0]
    payload = _recv_exact(sock, length - 4) if length > 4 else b""
    return msg_type, payload


def _send_packet(sock: socket.socket, msg_type: str | None, payload: bytes) -> None:
    if msg_type is None:
        packet = struct.pack("!I", len(payload) + 4) + payload
    else:
        packet = msg_type.encode("ascii") + struct.pack("!I", len(payload) + 4) + payload
    sock.sendall(packet)


def _parse_error_fields(payload: bytes) -> str:
    parts = []
    idx = 0
    while idx < len(payload):
        code = chr(payload[idx])
        idx += 1
        if code == "\x00":
            break
        end = payload.find(b"\x00", idx)
        if end == -1:
            break
        text = payload[idx:end].decode("utf-8", errors="replace")
        idx = end + 1
        if code in ("S", "C", "M", "D", "H"):
            parts.append(f"{code}={text}")
    return "; ".join(parts) or "PostgreSQL error"


def _scram_hi(password: bytes, salt: bytes, iterations: int) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password, salt, iterations)


def _hmac_sha256(key: bytes, msg: bytes) -> bytes:
    return hmac.new(key, msg, hashlib.sha256).digest()


def _xor_bytes(a: bytes, b: bytes) -> bytes:
    return bytes(x ^ y for x, y in zip(a, b))


def sql_literal(value: Any) -> str:
    """Escape a Python value cleanly as a PostgreSQL UTF-8 SQL literal."""
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, (dict, list)):
        text = json.dumps(value, ensure_ascii=False)
    else:
        text = str(value)
    if "'" in text or "\\" in text:
        escaped = text.replace("'", "''")
        return f"'{escaped}'"
    return f"'{text}'"


def format_sql(sql: str, *params: Any) -> str:
    """Substitute %s placeholders safely using sql_literal."""
    if not params:
        return sql
    parts = sql.split("%s")
    if len(parts) - 1 != len(params):
        raise ValueError(f"Jumlah placeholder (%s={len(parts)-1}) != parameter ({len(params)})")
    out = [parts[0]]
    for idx, param in enumerate(params):
        out.append(sql_literal(param))
        out.append(parts[idx + 1])
    return "".join(out)


class PgConnection:
    """Synchronous PostgreSQL wire connection supporting UTF-8 text queries."""

    def __init__(self, db: DbInfo, timeout: float = 15.0) -> None:
        self.db = db
        self.sock = socket.create_connection((db.host, db.port), timeout=timeout)
        self.sock.settimeout(timeout)
        self._handshake()

    def _handshake(self) -> None:
        startup = (
            struct.pack("!I", 196608)
            + b"user\x00"
            + self.db.user.encode("utf-8")
            + b"\x00database\x00"
            + self.db.database.encode("utf-8")
            + b"\x00client_encoding\x00UTF8\x00\x00"
        )
        _send_packet(self.sock, None, startup)

        scram_state: dict[str, Any] = {}
        while True:
            msg_type, payload = _read_message(self.sock)
            if msg_type == "R":
                auth_code = struct.unpack("!I", payload[:4])[0]
                if auth_code == 0:
                    continue
                if auth_code == 3:
                    _send_packet(self.sock, "p", self.db.password.encode("utf-8") + b"\x00")
                elif auth_code == 5:
                    salt = payload[4:8]
                    step1 = hashlib.md5(
                        self.db.password.encode("utf-8") + self.db.user.encode("utf-8")
                    ).hexdigest().encode("ascii")
                    digest = "md5" + hashlib.md5(step1 + salt).hexdigest()
                    _send_packet(self.sock, "p", digest.encode("ascii") + b"\x00")
                elif auth_code == 10:
                    client_nonce = base64.b64encode(os.urandom(18)).decode("ascii")
                    bare = f"n=,r={client_nonce}"
                    scram_state["client_first_bare"] = bare
                    scram_state["client_nonce"] = client_nonce
                    initial = f"n,,{bare}".encode("utf-8")
                    mech = b"SCRAM-SHA-256\x00"
                    _send_packet(
                        self.sock,
                        "p",
                        mech + struct.pack("!i", len(initial)) + initial,
                    )
                elif auth_code == 11:
                    server_first = payload[4:].decode("utf-8")
                    attrs = dict(item.split("=", 1) for item in server_first.split(","))
                    srv_nonce = attrs["r"]
                    if not srv_nonce.startswith(scram_state["client_nonce"]):
                        raise PgError("SCRAM server nonce tidak cocok.")
                    salt = base64.b64decode(attrs["s"])
                    iterations = int(attrs["i"])
                    salted_pw = _scram_hi(self.db.password.encode("utf-8"), salt, iterations)
                    client_key = _hmac_sha256(salted_pw, b"Client Key")
                    stored_key = hashlib.sha256(client_key).digest()
                    without_proof = f"c=biws,r={srv_nonce}"
                    auth_message = (
                        f"{scram_state['client_first_bare']},{server_first},{without_proof}"
                    ).encode("utf-8")
                    client_sig = _hmac_sha256(stored_key, auth_message)
                    proof = base64.b64encode(_xor_bytes(client_key, client_sig)).decode("ascii")
                    server_key = _hmac_sha256(salted_pw, b"Server Key")
                    scram_state["expected_server_sig"] = base64.b64encode(
                        _hmac_sha256(server_key, auth_message)
                    ).decode("ascii")
                    final_msg = f"{without_proof},p={proof}".encode("utf-8")
                    _send_packet(self.sock, "p", final_msg)
                elif auth_code == 12:
                    verifier = payload[4:].decode("utf-8")
                    if not verifier.startswith("v="):
                        raise PgError("SCRAM server final invalid.")
                    if not hmac.compare_digest(
                        verifier[2:], scram_state["expected_server_sig"]
                    ):
                        raise PgError("SCRAM server signature verification failed.")
                else:
                    raise PgError(f"Metode autentikasi PostgreSQL belum didukung: {auth_code}")
            elif msg_type in ("S", "K", "N"):
                continue
            elif msg_type == "Z":
                break
            elif msg_type == "E":
                raise PgError(_parse_error_fields(payload))
            else:
                raise PgError(f"Pesan handshake PostgreSQL tidak dikenali: {msg_type!r}")

    def query(self, sql: str, *params: Any) -> list[dict[str, str | None]]:
        full_sql = format_sql(sql, *params) if params else sql
        _send_packet(self.sock, "Q", full_sql.encode("utf-8") + b"\x00")
        columns: list[str] = []
        rows: list[dict[str, str | None]] = []
        error_msg: str | None = None
        while True:
            msg_type, payload = _read_message(self.sock)
            if msg_type == "T":
                col_count = struct.unpack("!H", payload[:2])[0]
                offset = 2
                columns = []
                for _ in range(col_count):
                    end = payload.find(b"\x00", offset)
                    columns.append(payload[offset:end].decode("utf-8"))
                    offset = end + 1 + 18
            elif msg_type == "D":
                field_count = struct.unpack("!H", payload[:2])[0]
                offset = 2
                row: dict[str, str | None] = {}
                for idx in range(field_count):
                    field_len = struct.unpack("!i", payload[offset : offset + 4])[0]
                    offset += 4
                    col_name = columns[idx] if idx < len(columns) else f"col_{idx}"
                    if field_len == -1:
                        row[col_name] = None
                    else:
                        row[col_name] = payload[offset : offset + field_len].decode("utf-8")
                        offset += field_len
                rows.append(row)
            elif msg_type in ("C", "I", "N", "S"):
                continue
            elif msg_type == "E":
                error_msg = _parse_error_fields(payload)
            elif msg_type == "Z":
                if error_msg is not None:
                    raise PgError(error_msg)
                return rows

    def scalar(self, sql: str, *params: Any) -> str | None:
        rows = self.query(sql, *params)
        if not rows:
            return None
        first_val = next(iter(rows[0].values()))
        return first_val

    def execute(self, sql: str, *params: Any) -> None:
        self.query(sql, *params)

    def close(self) -> None:
        try:
            _send_packet(self.sock, "X", b"")
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass

    def __enter__(self) -> "PgConnection":
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()


def wait_for_postgres(db: DbInfo, timeout: float = 20.0) -> PgConnection:
    deadline = time.monotonic() + timeout
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            conn = PgConnection(db, timeout=5.0)
            assert conn.scalar("SELECT 1") == "1"
            actual_db = conn.scalar("SELECT current_database()")
            if actual_db != db.database:
                conn.close()
                raise PgError(f"Database aktif {actual_db!r} != target {db.database!r}")
            return conn
        except Exception as err:
            last_err = err
            time.sleep(0.5)
    raise PgError(f"PostgreSQL uji tidak siap dalam {timeout}s: {last_err}")
