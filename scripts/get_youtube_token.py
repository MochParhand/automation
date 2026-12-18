"""One-time Google OAuth helper to obtain YOUTUBE_REFRESH_TOKEN and save it to .env."""
import http.server
import json
import os
import pathlib
import urllib.parse
import urllib.request
import webbrowser

ROOT = pathlib.Path(__file__).resolve().parent.parent
ENV_PATH = ROOT / ".env"
PORT = 8765
REDIRECT_URI = f"http://localhost:{PORT}"
SCOPE = "https://www.googleapis.com/auth/youtube.upload"


def load_env(path: pathlib.Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip()
    return values


def save_refresh_token(path: pathlib.Path, token: str) -> None:
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    updated = False
    for idx, line in enumerate(lines):
        if line.startswith("YOUTUBE_REFRESH_TOKEN="):
            lines[idx] = f"YOUTUBE_REFRESH_TOKEN={token}"
            updated = True
            break
    if not updated:
        lines.append(f"YOUTUBE_REFRESH_TOKEN={token}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    env = load_env(ENV_PATH)
    client_id = env.get("YOUTUBE_CLIENT_ID") or os.environ.get("YOUTUBE_CLIENT_ID", "")
    client_secret = env.get("YOUTUBE_CLIENT_SECRET") or os.environ.get("YOUTUBE_CLIENT_SECRET", "")
    if not client_id or not client_secret:
        raise SystemExit("YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET belum ada di .env")

    auth_url = (
        "https://accounts.google.com/o/oauth2/v2/auth?"
        + urllib.parse.urlencode(
            {
                "client_id": client_id,
                "redirect_uri": REDIRECT_URI,
                "response_type": "code",
                "scope": SCOPE,
                "access_type": "offline",
                "prompt": "consent",
            }
        )
    )

    result: dict[str, str | None] = {"code": None, "error": None}

    class CallbackHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            result["code"] = (query.get("code") or [None])[0]
            result["error"] = (query.get("error") or [None])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = (
                "<h2>Berhasil! Token YouTube sedang disimpan.</h2><p>Silakan tutup tab ini dan kembali ke terminal.</p>"
                if result["code"]
                else f"<h2>Gagal otorisasi: {result['error']}</h2>"
            )
            self.wfile.write(msg.encode("utf-8"))

        def log_message(self, format: str, *args: object) -> None:
            return

    server = http.server.HTTPServer(("127.0.0.1", PORT), CallbackHandler)
    print(f"Membuka halaman login Google YouTube...\nJika tidak terbuka otomatis, buka:\n{auth_url}\n")
    webbrowser.open(auth_url)
    server.handle_request()
    server.server_close()

    if not result["code"]:
        raise SystemExit(f"Otorisasi dibatalkan/gagal: {result['error']}")

    data = urllib.parse.urlencode(
        {
            "code": result["code"],
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": REDIRECT_URI,
            "grant_type": "authorization_code",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=data,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    refresh_token = payload.get("refresh_token")
    if not refresh_token:
        raise SystemExit(f"Google tidak mengembalikan refresh_token. Response: {payload}")

    save_refresh_token(ENV_PATH, refresh_token)
    print("SUKSES! YOUTUBE_REFRESH_TOKEN sudah otomatis tersimpan di .env.")
    print("Restart worker agar @AutoPublisher langsung bisa upload ke YouTube!")


if __name__ == "__main__":
    main()
