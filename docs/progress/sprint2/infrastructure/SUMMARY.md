# Ringkasan Progres Sprint 2 · Jalur Infrastructure (`INF`)

- **Jalur:** `INF` (Infrastructure / DevOps / SRE)
- **Working Branch:** `sprint2/infrastructure`
- **Basis Sinkronisasi:** `origin/sprint2/infrastructure` (`1192661`) + merge `origin/integration/sprint-2` (`24cf431`, mencakup `main` `1d713f5`)
- **Status Jalur INF:** `READY_FOR_REVIEW` *(seluruh deliverable, sinkronisasi konflik, kompatibilitas auth/RBAC/Operations/Intelligence, pembaruan GitHub Actions Node 24, dan validasi runtime Docker lokal telah lulus; kriteria gabungan `T13` masih `BLOCKED` menunggu runner FE `S2-10`, runner QA `S2-08`/`S2-09`, serta merge perbaikan `rustfmt` dari `sprint2/backend` di branch integrasi)*

---

## 1. Sinkronisasi Branch & Resolusi Konflik Merge

Saat menyinkronkan `sprint2/infrastructure` (`1192661`) dengan `origin/integration/sprint-2` (`24cf431`), tiga file mengalami konflik merge dan diselesaikan secara manual tanpa mengubah kode sumber `backend/` maupun `frontend/`:

1. **`.dockerignore` (`add/add`):** Menggabungkan daftar pengecualian hardening `INF` (`.git`, `.github`, secret/env, `docs/`, `tests/`, `*.md`, `target/`, `node_modules/`, `dist/`) dengan pengecualian `backend/.local-pg` dari `24cf431`.
2. **`docker-compose.yml` (`content`):** Mempertahankan seluruh hardening `INF` (binding loopback `127.0.0.1`, pemisahan network `backend_net`/`frontend_net`, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, `workspaces_data` `:ro` di `core-api` dan `:rw` di `worker`, rotasi log, preservasi volume `postgres_data`), sekaligus menyesuaikan port frontend default ke `127.0.0.1:${FRONTEND_PORT:-5173}:8080` agar selaras dengan `main`, menambahkan `API_TOKEN`, `SECRET_ENCRYPTION_KEY`, `FRONTEND_ORIGIN`, dan `ENABLE_WORKSPACE_COMMANDS`, serta memperbarui *container healthcheck* `core-api` ke `/api/v1/auth/setup`.
3. **`.github/workflows/ci.yml` (`content`):** Menggabungkan pipeline 8-job `INF` dengan pemeriksaan auth/sesi dari `24cf431`, memperbarui seluruh action ke versi runtime Node.js 24 (`node24`), tetap mempertahankan `rust-fmt` (`cargo fmt --all -- --check`) secara ketat, serta menambahkan pemeriksaan smoke test terautentikasi untuk `/health`, `/divisions`, `/tools`, `/agents`, dan `/activity` baik pada job `backend` (PostgreSQL 16) maupun job `docker` (`docker-compose.test.yml`).

---

## 2. Perubahan Kompatibilitas, Keamanan & CI (Pasca-Sinkronisasi)

| Area | Perubahan |
| --- | --- |
| **Auth, Secrets & CORS di Compose** | Menambahkan `API_TOKEN`, `SECRET_ENCRYPTION_KEY`, `FRONTEND_ORIGIN`, dan `ENABLE_WORKSPACE_COMMANDS` pada `docker-compose.yml` (fallback dev lokal opsional agar berjalan tanpa `.env` dan tetap lolos `config --quiet`), `docker/docker-compose.test.yml`, dan `docker/docker-compose.prod.yml` (wajib fail-fast `${VAR:?}` tanpa default). |
| **Healthcheck Kompatibel Auth** | Karena `/api/v1/health` pada `integration/sprint-2` mengembalikan `401` untuk klien anonim, container `HEALTHCHECK` `core-api` di `docker/Dockerfile.backend`, `docker-compose.yml`, `docker/docker-compose.test.yml`, dan `docker/docker-compose.prod.yml` diperbarui ke `curl -fsS http://127.0.0.1:3001/api/v1/auth/setup | grep -q '"needs_setup":'` (tetap memverifikasi server HTTP, koneksi PostgreSQL, dan migrasi tanpa melemahkan autentikasi `/health`). |
| **GitHub Actions Node.js 24 (`node24`)** | Menghilangkan peringatan deprecation Node.js 20 dengan memutakhirkan action ke rilis Node 24 resmi: `actions/checkout@v6`, `actions/setup-node@v6`, `actions/cache@v5`, `docker/setup-buildx-action@v4`, dan `docker/build-push-action@v7`. |
| **Smoke Test CI Backend & Docker** | Di `.github/workflows/ci.yml` (`backend` & `docker`), smoke test membangkitkan `API_TOKEN` dan `SECRET_ENCRYPTION_KEY` epiferal (`openssl rand -hex 32`), memastikan request anonim ke `/health`, `/divisions`, `/activity` ditolak (`401`), mendaftar admin sintetis lewat `POST /api/v1/auth/setup` tanpa mencetak token ke log, serta memverifikasi `/health` (`{"status":"ok","db":"connected"}`), `/divisions`, `/tools`, `/agents`, `/activity`, dan `/usr/local/bin/worker-healthcheck.sh`. |
| **Ketahanan Line Ending Skrip Linux** | Menormalisasi `docker/scripts/*.sh` ke `LF` dan menambahkan `sed -i 's/\r$//'` di `docker/Dockerfile.backend` agar checkout Windows tidak merusak eksekusi `/usr/local/bin/worker-healthcheck.sh` di container Linux. |
| **Template & Runbook** | Menyelaraskan `docker/.env.dev.example`, `docker/.env.test.example`, `docker/.env.prod.example`, serta `docs/infra/SETUP.md` dengan variabel auth/encryption baru dan port loopback `5173`. |

---

## 3. Daftar File Milik `INF` yang Diubah / Diselesaikan

- `.dockerignore`
- `.github/workflows/ci.yml`
- `docker-compose.yml`
- `docker/Dockerfile.backend`
- `docker/docker-compose.test.yml`
- `docker/docker-compose.prod.yml`
- `docker/.env.dev.example`
- `docker/.env.test.example`
- `docker/.env.prod.example`
- `docker/scripts/backup-postgres.sh`, `docker/scripts/restore-postgres-test.sh`, `docker/scripts/worker-healthcheck.sh` (normalisasi LF)
- `docs/infra/SETUP.md`
- `docs/progress/sprint2/infrastructure/SUMMARY.md`

*(Pemeriksaan `git diff --name-only origin/integration/sprint-2 -- backend/ frontend/` menghasilkan output kosong — 0 file aplikasi backend/frontend diubah oleh jalur INF.)*

---

## 4. Hasil Validasi Lokal (WSL2 Ubuntu + Docker Engine 29.1.3 + Compose v2.40.3)

Seluruh validasi stateful dijalankan pada project terisolasi `inf_s2_val_sync` (port loopback `55435`, `13015`, `18085`) dan `inf_s2_test_smoke` (`55432`, `13001`) tanpa menyentuh volume atau database pengguna, serta dibersihkan kembali setelah selesai (`down -v --remove-orphans`):

| No | Validasi | Exit Code | Status | Bukti Aktual |
| --- | --- | --- | --- | --- |
| 1 | `docker compose config --quiet` (dev, test, prod fail-fast & valid) | `0` | **PASS** | `docker-compose.yml` dan `docker-compose.test.yml` valid tanpa `.env`; `docker-compose.prod.yml` menolak config jika `API_TOKEN`/`SECRET_ENCRYPTION_KEY`/`POSTGRES_*`/`FRONTEND_ORIGIN` kosong dan lulus saat terisi. |
| 2 | Multi-stage Docker image build (`frontend`, `core-api`, `worker`) | `0` | **PASS** | Ketiga image terbangun bersih (`core-api` 8.0 MB binary, `worker` 7.3 MB binary, `frontend` Vite PWA + Nginx unprivileged); non-root UID terverifikasi (`!= 0`), `ffmpeg 5.1.9`, `ffprobe 5.1.9`, `Python 3.11.2`. |
| 3 | Isolated stack startup (`up -d --no-build --wait`) | `0` | **PASS** | Keempat container (`postgres`, `core-api`, `worker`, `frontend`) `healthy` sesuai urutan dependensi; binding port terbatas ke `127.0.0.1`. |
| 4 | PostgreSQL 16 readiness | `0` | **PASS** | `pg_isready` menerima koneksi; query `SELECT 1, current_database()` mengembalikan `1|automation`. |
| 5 | API auth, RBAC, Operations & Intelligence smoke test | `0` | **PASS** | `/auth/setup` mengembalikan `{"needs_setup":true}`; anonim `/health`, `/divisions`, `/activity` mengembalikan `401`; pasca-setup mengembalikan `{"status":"ok","db":"connected"}` dan list valid di `/divisions`, `/tools`, `/agents`, `/activity`. |
| 6 | Worker activity & healthcheck | `0` | **PASS** | `worker-healthcheck.sh` keluar `0`; log worker memuat `INFO worker: worker started`. |
| 7 | Frontend HTTP & reverse proxy | `0` | **PASS** | `GET http://127.0.0.1:18085/` HTTP `200`, `/healthz` mengembalikan `ok`, proxy `/api/v1/auth/setup` meneruskan ke `core-api` HTTP `200`. |
| 8 | Shared workspace & restart persistence (tanpa `-v`) | `0` | **PASS** | `worker` menulis `probe.txt`, `core-api` (`:ro`) menolak write, endpoint `/tasks/:id/artifacts` via proxy mengunduh isi persis; setelah `stop` + `up -d`, baris `InfraSmokeDiv` dan `probe.txt` bertahan utuh serta seluruh service kembali `healthy`. |
| 9 | Test stack (`docker/docker-compose.test.yml`) smoke check | `0` | **PASS** | `postgres_test`, `core-api`, dan `worker` seluruhnya `healthy`; `/api/v1/auth/setup` -> `{"needs_setup":true}` dan `worker-healthcheck.sh` lulus. |
| 10 | `cargo fmt --all -- --check` pada basis `24cf431` | `1` | **FAIL (BE)** | Gagal karena diff formatting pada kode Rust dari `integration/sprint-2` (`auth.rs`, `main.rs`, `shared/src/*`, `worker/src/main.rs`). **Tetap dipertahankan wajib di CI** dan dilaporkan ke pemilik backend. |

---

## 5. Status Kriteria & Blocker Lintas Tim

| ID | Status | Keterangan |
| --- | --- | --- |
| **T11** | **PASS** | PostgreSQL terikat ke `127.0.0.1`, persistensi restart tanpa `-v` terverifikasi, dan readiness check lulus. |
| **T12** | **PASS** | Compose dev/test/prod tervalidasi, startup & rollback terdokumentasi di `docs/infra/`, artefak dari `worker` terbaca via `core-api` & Nginx proxy, dan kendala Linux terdokumentasi. |
| **T13** | **BLOCKED (Lintas Tim)** | Workflow CI sudah siap dan ketat (termasuk PostgreSQL 16 + Node 24 actions + integration auth/RBAC/Operations/Intelligence + Docker smoke check). Runner `frontend-test` (`S2-10`), runner `qa-regression` (`S2-08`/`S2-09`), dan perbaikan `cargo fmt` (sudah ditangani di `sprint2/backend`) perlu digabungkan di `integration/sprint-2` agar seluruh job CI lulus serentak. *(Hasil eksekusi GitHub Actions untuk push terbaru dipantau pada tab Actions branch `sprint2/infrastructure`.)* |

### Ketergantungan & Tindak Lanjut
- **Backend (`sprint2/backend`):** Pastikan perbaikan `cargo fmt --all` dan `clippy --all-targets` ikut tergabung saat integrasi agar job `rust-fmt` lulus.
- **Frontend (`sprint2/frontend`):** Tambahkan `scripts.test` di `frontend/package.json` (`S2-10`) untuk mengaktifkan job `frontend-test`.
- **QA (`sprint2/qa`):** Sediakan `tests/sprint2/run.py` (`S2-08`/`S2-09`) yang kompatibel dengan `TEST_DATABASE_URL` dan auth sesi (`API_TOKEN`/`SECRET_ENCRYPTION_KEY`) untuk mengaktifkan job `qa-regression`.
