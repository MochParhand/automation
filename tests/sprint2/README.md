# Sprint 2 QA Automation & Integration Suite

Rangkaian pengujian integrasi dan regresi otomatis noninteraktif untuk **AI Command Center (Sprint 2)**. Seluruh skenario memakai PostgreSQL 16 terisolasi dan server HTTP loopback tiruan (tanpa API berbayar, tanpa upload nyata, dan tanpa notifikasi eksternal).

## Struktur

```text
tests/sprint2/
├── run.py                  # Runner utama noninteraktif (dipakai oleh CI & lokal)
├── README.md
├── fixtures/
│   ├── config.py           # Validasi TEST_DATABASE_URL (lokal + *_test) & binary backend
│   ├── pg.py               # Klien PostgreSQL v3 murni Python (SCRAM-SHA-256 / UTF-8)
│   ├── http_client.py      # Pembantu HTTP Bearer + Idempotency-Key + pembaca body error
│   ├── processes.py        # Orkestrasi proses core-api & worker terisolasi
│   └── harness.py          # Setup bootstrap admin sintetis, mock servers, dan cleanup
├── mocks/
│   └── servers.py          # Mock loopback untuk OpenAI/Gemini/Claude LLM & Webhook receiver
├── test_commands.py        # Command idempotency (T03)
├── test_approval.py        # Approval gate eksternal, imutabilitas proposal & double approve (T01)
├── test_worker.py          # Heartbeat, lease recovery, fencing & reconciliation (T02)
├── test_auth.py            # Autentikasi, sesi, RBAC viewer/member/admin & non-disclosure (T09)
├── test_settings.py        # Kontrak Settings alias, Task/Message, Unicode/UTF-8 & trigger DB (T04, T06)
└── test_regression.py      # Health, enkripsi provider, fallback 503, budget, scheduler & workspace (T10)
```

## Prasyarat

1. **Binary backend terkompilasi** (dari direktori `backend/`):
   ```bash
   cd backend
   cargo build --workspace --locked
   ```
2. **PostgreSQL 16 uji terisolasi**:
   - Wajib mengatur `TEST_DATABASE_URL`.
   - Host harus loopback lokal (`127.0.0.1`, `localhost`, atau `::1`).
   - Nama database **wajib** berakhiran `_test` (misalnya `automation_test`).

## Menjalankan Suite

Dari root repository:

```bash
export TEST_DATABASE_URL="postgres://ci:ci_only@127.0.0.1:5432/automation_test"
python3 tests/sprint2/run.py
```

Environment variable opsional (otomatis di-generate secara ephemeral jika kosong atau placeholder):
- `API_TOKEN` (minimal 32 karakter)
- `SECRET_ENCRYPTION_KEY` (64 karakter hex)
- `CORE_API_BIN` / `WORKER_BIN` (override path binary backend bila di luar `backend/target/{debug,release}`)

## Kode Keluar (`Exit Code`)

- `0`: Semua test yang dijalankan `PASS` (`total > 0` dan `FAIL == 0`).
- `1`: Ada test `FAIL`/`ERROR` atau jumlah test dieksekusi `0`.
- `2`: Prasyarat gagal (`TEST_DATABASE_URL` nonlokal / tidak berakhiran `_test`, DB tidak terjangkau, atau binary backend belum tersedia).
