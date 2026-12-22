# Ringkasan Progres & Laporan Deployment Readiness Sprint 2 · Jalur Infrastructure (`INF`)

- **Jalur:** `INF` (Infrastructure / DevOps / SRE / Deployment Reliability)
- **Working Branch:** `sprint2/infrastructure`
- **Basis Sinkronisasi:** `origin/sprint2/infrastructure` (`4563841`, yang merupakan hasil merge `1192661` + `origin/integration/sprint-2` `24cf431` / `main` `1d713f5`)
  - *Catatan status sinkronisasi backend:* Saat `git fetch --all --prune` dijalankan, `origin/integration/sprint-2` masih berada di `24cf431` (sudah menjadi ancestor `sprint2/infrastructure` `4563841`), sementara perbaikan terbaru backend (`origin/sprint2/backend` `533fd86`, termasuk `cargo fmt` dan fitur S2-01..S2-04) **belum di-merge ke `integration/sprint-2`**. Sesuai batas jalur, `sprint2/infrastructure` hanya menyinkronkan `integration/sprint-2` dan tidak memodifikasi kode sumber `backend/` maupun `frontend/`.
- **Status Jalur INF:** `READY_FOR_REVIEW` *(seluruh validasi full stack, reliability, dan production readiness pada sisi infrastruktur berstatus **PASS**; kesiapan rilis penuh dan `T13` masih **BLOCKED** lintas tim menunggu merge `sprint2/backend`, `sprint2/frontend`, dan `sprint2/qa` ke `integration/sprint-2`)*

---

## 1. Perbaikan Tambahan pada Siklus Validasi Deployment Readiness

Selama validasi dari environment bersih di branch `sprint2/infrastructure` pasca-sinkronisasi `4563841`, ditemukan dan diperbaiki temuan berikut tanpa menyentuh kode aplikasi `backend/` maupun `frontend/`:

1. **Perbaikan Pewarisan Security Headers & Hardening Nginx (`docker/nginx/default.conf`):**
   - Uji `curl -I http://127.0.0.1:15173/` mengungkap bahwa blok `location = /index.html` dan `location /assets/` yang memiliki `add_header Cache-Control` menimpa (tidak mewarisi) `add_header` keamanan di level `server {}` (perilaku standar Nginx).
   - Diperbaiki dengan menambahkan kembali `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, dan `Referrer-Policy: strict-origin-when-cross-origin` pada kedua blok `location`, serta menambahkan `server_tokens off;` (menghilangkan versi Nginx di header `Server`) dan `client_max_body_size 16m;`. Terverifikasi **PASS** setelah rebuild.
2. **Penyelarasan Dokumentasi Operasional Pasca-Integrasi Auth/RBAC & Enkripsi Secret:**
   - `docs/infra/DEPLOYMENT.md`: Diselaraskan dengan modul auth/RBAC, enkripsi AES-256-GCM (`SECRET_ENCRYPTION_KEY`), daftar variabel wajib produksi (`API_TOKEN`, `SECRET_ENCRYPTION_KEY`, `FRONTEND_ORIGIN`), verifikasi pasca-deploy & rollback (`/api/v1/auth/setup` + `/api/v1/health` terautentikasi + cek anonim `401`), rasio batas koneksi pool DB (`20` maks vs `100` `max_connections`), serta persyaratan reverse proxy & HTTPS (TLS 1.2+, HSTS, timeout 120s).
   - `docs/infra/MONITORING.md`: Diselaraskan pada tabel health check `core-api` (container probe `/api/v1/auth/setup` + authenticated probe `/api/v1/health`).
   - `docs/infra/TROUBLESHOOTING.md`: Diselaraskan perintah diagnosis `core-api` & `frontend` ke `/api/v1/auth/setup` serta ditambahkan panduan diagnosis kegagalan fail-fast untuk `API_TOKEN` dan `SECRET_ENCRYPTION_KEY`.

---

## 2. Laporan Deployment Readiness (Tahap 1 – Tahap 4)

Seluruh pengujian runtime stateful dijalankan dari environment bersih pada project Compose terisolasi (`-p dr_clean_val` dengan port loopback `55441`, `13041`, `15173` dan `-p dr_ci_smoke` dengan port `55442`, `13042`) menggunakan data sintetis tanpa menyentuh volume/database pengguna, lalu dibersihkan hanya pada project uji sementara.

### TAHAP 1 — Validasi Full Stack (Environment Bersih)

| Komponen | Status | Bukti Pengujian Aktual |
| --- | --- | --- |
| **PostgreSQL 16** | **PASS** | `postgres:16-alpine` (`PostgreSQL 16.16`) berstatus `healthy`, `pg_isready` menerima koneksi, `max_connections=100`, port host terikat hanya ke `127.0.0.1:55441->5432`. |
| **Database Migration** | **PASS** | 6/6 migrasi SQLx berhasil (`_sqlx_migrations` `success = true`), membentuk 12 tabel publik (`app_users`, `app_sessions`, `activity_events`, `knowledge_docs`, `divisions`, `llm_providers`, `agents`, `tasks`, `task_logs`, `api_usage`, `settings`, `_sqlx_migrations`). |
| **Core API** | **PASS** | `dr_clean_val-core-api-1` `healthy` (UID `10001`, `read_only: true`, `cap_drop: [ALL]`), RAM idle `1.52 MiB`, merespons normal baik langsung maupun melalui proxy Nginx. |
| **Authentication & RBAC** | **PASS** | Pre-setup `GET /api/v1/auth/setup` → `{"needs_setup":true}` (direct & proxy). Akses anonim ke 5 rute terproteksi (`/health`, `/divisions`, `/activity`, `/users`, `/providers`) ditolak HTTP `401`. Pasca `POST /api/v1/auth/setup`, `needs_setup` menjadi `false`; `GET /auth/me` (`role=admin`), `GET /health` (`{"status":"ok","db":"connected"}`), `/divisions`, `/tools`, `/agents`, `/activity` seluruhnya HTTP `200`. |
| **Enkripsi Secret at Rest** | **PASS** | Pembuatan provider dengan dummy key sintetis via `POST /api/v1/providers` tersimpan di PostgreSQL dalam format `enc:v1:...` (AES-256-GCM) dan tidak memuat plaintext. |
| **Worker** | **PASS** | `dr_clean_val-worker-1` `healthy` (UID `10001`, `read_only: true`, `cap_drop: [ALL]`, tanpa port host), RAM idle `1.69 MiB`, `worker-healthcheck.sh` exit `0`. |
| **FFmpeg (Runtime Linux)** | **PASS** | Uji render end-to-end di dalam container non-root `worker` (`ffmpeg` filter `gradients` + `drawtext` dengan font DejaVu + codec `libx264` ke `tmpfs /tmp` → verifikasi `ffprobe` menghasilkan `h264,320,240`) lulus dengan exit `0`. |
| **Frontend & Nginx Security** | **PASS** | `dr_clean_val-frontend-1` `healthy` (UID `101`, `read_only: true`, RAM idle `4.32 MiB`), `GET /` HTTP `200`, `GET /healthz` HTTP `200 ok`, `Server: nginx` tanpa versi (`server_tokens off`), header `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, dan `Cache-Control: no-cache` terverifikasi pada `GET /`. |
| **Shared Workspace & Persistent Storage** | **PASS** | `worker` (`rw`) menulis `/app/backend/workspaces/<task_id>/dr-probe.txt`; `core-api` (`ro`) menolak operasi tulis; unduhan terautentikasi melalui proxy `frontend` + `core-api` mengembalikan isi persis `dr-shared-artifact-ok`. |

### TAHAP 2 — Reliability & Failure Recovery

| Skenario Uji | Status | Bukti Pengujian Aktual |
| --- | --- | --- |
| **Restart Worker** | **PASS** | `docker compose -p dr_clean_val restart worker` → kembali `healthy`, `worker-healthcheck.sh` exit `0`. |
| **Restart Core API** | **PASS** | `docker compose -p dr_clean_val restart core-api` → kembali `healthy`; sesi Bearer dan daftar provider terenkripsi tetap valid (`HTTP 200`). |
| **Restart Database & Recovery Service** | **PASS** | `docker compose -p dr_clean_val restart postgres` → `postgres` kembali `healthy`; **tanpa me-restart `core-api` maupun `worker`**, pool SQLx pada `core-api` dan `worker` pulih otomatis (`/api/v1/health` → `ok`/`connected`, `worker-healthcheck.sh` exit `0`). |
| **Full Stop/Up Persistence Data** | **PASS** | `docker compose -p dr_clean_val stop && up -d --wait` (tanpa `-v`) mempertahankan `app_users` (`1` baris), `llm_providers`, `divisions`, `tasks`, serta file `dr-probe.txt` di `workspaces_data`, dan seluruh 4 container kembali `healthy`. |
| **Health Check** | **PASS** | Keempat container (`postgres`, `core-api`, `worker`, `frontend`) melaporkan status `healthy` konsisten saat startup awal maupun pasca-restart. |
| **Backup & Restore Database Pengujian** | **PASS** | `backup-postgres.sh` menghasilkan dump 30.214 bytes + checksum SHA-256 valid; `restore-postgres-test.sh` menolak target non-`_test` (`automation`) dan berhasil me-restore ke `automation_dr_restore_test` dengan 12/12 tabel dan data `DR Reliability Division` utuh. |
| **Penanganan Konfigurasi Tidak Lengkap (Fail-Fast)** | **PASS** | 3 uji negatif lulus: (1) `docker/docker-compose.prod.yml` menolak config saat env wajib kosong (`${VAR:?}`); (2) `core-api` keluar non-zero (fail-fast) saat `SECRET_ENCRYPTION_KEY` tidak valid; (3) `core-api` keluar non-zero (fail-fast) saat `API_TOKEN` berupa placeholder `replace-with-*` atau `< 32` karakter pada DB kosong. |

### TAHAP 3 — Production Readiness

| Kriteria | Status | Bukti & Evaluasi |
| --- | --- | --- |
| **Docker Image Size** | **PASS** | `core-api`: `146 MB`, `frontend`: `74.3 MB`, `worker`: `828 MB` (termasuk `ffmpeg` 5.1.9, `ffprobe`, `fontconfig`, `fonts-dejavu-core`, `python3` 3.11.2). |
| **Build Cache** | **PASS** | Multi-stage dependency caching aktif di `Dockerfile.backend` dan `Dockerfile.frontend`; rebuild tanpa perubahan source Rust menghasilkan 100% cache hit (`0.6s` export per image `core-api`/`worker`). |
| **Resource Limits** | **PASS** | `docker/docker-compose.prod.yml` menerapkan `mem_limit` & `pids_limit` pada semua layanan (`postgres` `1g`/256, `core-api` `256m`/128, `worker` `1536m`/256, `frontend` `128m`/64); konsumsi idle aktual jauh di bawah batas (backend gabungan `3.21 MiB`). |
| **Log Rotation** | **PASS** | Terverifikasi lewat `docker inspect`: `json-file` (`max-size: 10m`, `max-file: 3` di dev; `max-size: 20m`, `max-file: 5` di prod). |
| **Restart Policy** | **PASS** | `unless-stopped` di `docker-compose.yml` (terverifikasi lewat `docker inspect`); `always` di `docker/docker-compose.prod.yml`. |
| **Database Connection Limits** | **PASS** | `backend/crates/shared/src/db.rs` membatasi `max_connections(10)` per proses (`core-api` 10 + `worker` 10 = maks 20 koneksi) dibanding `POSTGRES_MAX_CONNECTIONS=100` (headroom 80 koneksi untuk admin/backup/monitoring). |
| **Secret Management** | **PASS** | AES-256-GCM (`enc:v1:`) terverifikasi di DB, fail-fast pada secret hilang/invalid, zero hardcoded prod secret, `.dockerignore` mengecualikan `.env*`/`*.key`/`*.pem`. *(Catatan: backup `SECRET_ENCRYPTION_KEY` di luar repo wajib dijaga operator.)* |
| **CORS Configuration** | **PASS** *(catatan integrasi)* | Runtime test memverifikasi `FRONTEND_ORIGIN` (`http://127.0.0.1:15173`) diizinkan dan origin tak tepercaya (`https://untrusted.example.invalid`) ditolak tanpa wildcard `*`. *(Catatan: header `Idempotency-Key` pada preflight akan aktif setelah `sprint2/backend` digabung ke `integration/sprint-2`.)* |
| **Reverse Proxy & HTTPS Requirements** | **PASS** | Nginx container unprivileged siap di `127.0.0.1:8080` (`server_tokens off`, `client_max_body_size 16m`, security headers lengkap, proxy `/api/`); persyaratan reverse proxy TLS eksternal (Caddy TLS 1.2+, HSTS, timeout 120s, `FRONTEND_ORIGIN=https://...`) terdokumentasi di `docs/infra/DEPLOYMENT.md`. |
| **Gerbang Publik (Pra-Deployment)** | **BLOCKED (Lintas Tim)** | Jangan ekspos publik sebelum `sprint2/backend`, `sprint2/frontend`, dan `sprint2/qa` digabung ke `integration/sprint-2` dan seluruh suite `T01`–`T13` lulus penuh di CI. |

### TAHAP 4 — CI Verification (Lokal + Bukti GitHub Actions Run `51189274024`)

Bukti eksekusi langsung GitHub Actions pada push `4563841` ([Run #51189274024](https://github.com/MochParhand/automation/actions/runs/51189274024)) dan verifikasi ulang lokal:

| Pemeriksaan CI | Status | Bukti Aktual |
| --- | --- | --- |
| **Rust Formatting (`rust-fmt`)** | **FAIL (BLOCKED oleh BE)** | Exit `1` pada lokal maupun GitHub Actions (15s) karena diff formatting kode Rust di `integration/sprint-2` (`24cf431`); perbaikan berada di `sprint2/backend` (`533fd86`) yang belum di-merge ke `integration/sprint-2`. **Tidak dinonaktifkan di CI.** |
| **Rust Clippy (`rust-clippy`)** | **PASS** | `cargo clippy --workspace --locked` lulus exit `0` lokal dan di GitHub Actions (21s). *(Catatan untuk BE: `--all-targets` masih exit `101` karena `clippy::unused_io_amount` di test `backend/crates/shared/src/llm.rs:592`.)* |
| **Backend Tests & PG16 Integration (`backend`)** | **PASS** | `cargo test --workspace --locked` exit `0` (11 lulus, 0 gagal, 1 diabaikan butuh `acc-command:local`) + GitHub Actions job `backend` **PASS** (50s, mencakup 6 migrasi, auth 401/200, `/health`, `/divisions`, `/tools`, `/agents`, `/activity`). |
| **Docker Compose Validation, Build & Smoke Test (`docker`)** | **PASS** | Lokal `docker-compose.test.yml` (`dr_ci_smoke`) **PASS** dan GitHub Actions job `docker` **PASS** (5m25s, mencakup config validation, build 3 image, non-root & FFmpeg check, serta auth/health/activity/worker smoke test). |
| **Frontend Build (`frontend`)** | **PASS** | `npm ci --no-audit --no-fund`, `npx tsc -b --noEmit`, `npm run build` (PWA generated), `test -s dist/index.html` exit `0` lokal dan GitHub Actions **PASS** (26s). |
| **Frontend Automated Tests (`frontend-test`)** | **SKIPPED (Siap Aktif)** | `frontend/package.json#scripts.test` belum tersedia di `integration/sprint-2` (`24cf431`). Job otomatis aktif begitu S2-10 digabung dan wajib lulus (fail jika hilang) di `main` dan `integration/*`. |
| **QA Regression Runner (`qa-regression`)** | **SKIPPED (Siap Aktif)** | `tests/sprint2/run.py` belum tersedia di `integration/sprint-2` (`24cf431`). Job otomatis aktif begitu S2-08/S2-09 digabung (menyediakan `TEST_DATABASE_URL`, `API_TOKEN`, `SECRET_ENCRYPTION_KEY`) dan wajib lulus di `main` dan `integration/*`. |

---

## 3. Status Kriteria Penerimaan & Ringkasan File

| ID | Status | Ringkasan |
| --- | --- | --- |
| **T11** | **PASS** | PostgreSQL dev terikat eksklusif `127.0.0.1`, persistensi restart & backup/restore terverifikasi, healthcheck lulus. |
| **T12** | **PASS** | Seluruh Compose dev/test/prod tervalidasi dari environment bersih, startup/rollback/monitoring terdokumentasi di `docs/infra/`, shared workspace (`worker` `rw` → `core-api` `ro`) + FFmpeg Linux terverifikasi end-to-end. |
| **T13** | **BLOCKED (Lintas Tim)** | Pipeline CI siap dan 5/6 pemeriksaan aktif lulus pada GitHub Actions (`#51189274024`); tinggal menunggu merge `sprint2/backend` (`rustfmt` + `clippy --all-targets`), `sprint2/frontend` (`npm test`), dan `sprint2/qa` (`tests/sprint2/run.py`) ke `integration/sprint-2`. |

### Perubahan File pada Siklus Ini (Area Kepemilikan `INF`)
- `docker/nginx/default.conf` — Perbaikan pewarisan security headers pada `location /assets/` & `location = /index.html`, tambah `server_tokens off;` dan `client_max_body_size 16m;`.
- `docs/infra/DEPLOYMENT.md` — Penyelarasan gerbang pra-deployment, env wajib produksi, verifikasi auth/rollback, DB connection limits, CORS, dan persyaratan reverse proxy HTTPS.
- `docs/infra/MONITORING.md` — Penyelarasan mekanisme health check `core-api` (`/api/v1/auth/setup` + authenticated `/api/v1/health`).
- `docs/infra/TROUBLESHOOTING.md` — Penyelarasan perintah diagnosis auth dan fail-fast `API_TOKEN`/`SECRET_ENCRYPTION_KEY`.
- `docs/progress/sprint2/infrastructure/SUMMARY.md` — Laporan Deployment Readiness lengkap Tahap 1–4.
