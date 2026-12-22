# Ringkasan Progres Sprint 2 · Jalur Infrastructure (`INF`)

- **Jalur:** `INF` (Infrastructure / DevOps / SRE)
- **Working Branch:** `sprint2/infrastructure`
- **Base Branch / SHA Awal:** `origin/setup/ai-sprint-2` & `origin/sprint2/infrastructure` (`c5d99c8ee6dda3d2bd5c5a5ba7ecc8effc9ef0ae`)
  - *Catatan sinkronisasi:* Saat `git fetch --all` dilakukan terhadap `origin`, branch `integration/sprint-2` belum tersedia di remote (`git ls-remote --heads origin` hanya memuat `main`, `setup/ai-sprint-1`, `setup/ai-sprint-2`, `sprint1/*`, dan `sprint2/*`). Oleh karena itu, working branch `sprint2/infrastructure` disinkronkan dari basis koordinasi Sprint 2 (`c5d99c8ee6dda3d2bd5c5a5ba7ecc8effc9ef0ae`) tanpa menghilangkan pekerjaan yang sudah ada.
- **Status Jalur INF:** `READY_FOR_REVIEW` *(seluruh deliverable dan validasi jalur `sprint2/infrastructure` selesai; kriteria gabungan `T13` tetap dicatat `BLOCKED` sampai runner FE `S2-10`, runner QA `S2-08`/`S2-09`, dan perbaikan `rustfmt` BE digabungkan di branch integrasi)*

---

## 1. Kondisi Sebelum dan Sesudah

| Aspek | Sebelum (`c5d99c8`) | Sesudah (`sprint2/infrastructure`) |
| --- | --- | --- |
| **PostgreSQL Dev Port Exposure** | Terbuka ke publik (`5432:5432` pada `0.0.0.0`). | Terbatas ke loopback (`127.0.0.1:${POSTGRES_PORT:-5432}:5432`); pada profil produksi (`docker/docker-compose.prod.yml`) berada di `data_net` (`internal: true`) tanpa eksposur port host. |
| **Containerisasi Aplikasi** | Hanya terdapat service `postgres` di `docker-compose.yml`; belum ada `Dockerfile` maupun `.dockerignore`. | Multi-stage build untuk `core-api`, `worker`, dan `frontend` (`docker/Dockerfile.backend`, `docker/Dockerfile.frontend`, `.dockerignore`) dengan cache layer dependency Cargo & npm. |
| **Keamanan Container** | Tidak ada konfigurasi non-root, `cap_drop`, maupun `read_only`. | Seluruh container aplikasi non-root (`core-api`/`worker` UID `10001`, `frontend` Nginx unprivileged UID `101`), `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, rotasi log `json-file`. |
| **Shared Workspace & Artefak** | Tidak terpasang antar container; `workspace::root()` memakai `env!("CARGO_MANIFEST_DIR")` compile-time. | Volume bersama `workspaces_data` di-mount pada `/app/backend/workspaces` (`worker`: `rw`, `core-api`: `ro`), dengan anchor direktori `/app/backend/crates/shared` sehingga `canonicalize()` berfungsi penuh dan `core-api` langsung membaca artefak dari `worker` tanpa mengubah kode Rust. |
| **Dependency Readiness & Health Check** | Hanya `postgres` punya health check; belum ada health check `core-api` (container), `worker`, atau `frontend`. | Health check lengkap di semua 4 service (`pg_isready`, `/api/v1/health`, `worker-healthcheck.sh`, `/healthz`) dengan urutan startup `postgres` → `core-api` (migrasi) → `worker` & `frontend`. |
| **Tooling Linux Worker (FFmpeg)** | Belum ada image worker; risiko kegagalan FFmpeg, font `drawtext`, dan perintah `python` di Linux. | Image `worker` menyertakan `ffmpeg` 5.1.9, `ffprobe` 5.1.9, `fontconfig`, `fonts-dejavu-core`, serta `python3` 3.11.2 dengan symlink `/usr/local/bin/python`. |
| **Pemisahan Environment** | Hanya `.env.example` dasar (5 variabel) dan kredensial hardcoded di Compose. | Dipisahkan menjadi `docker-compose.yml` + `docker/.env.dev.example` (dev), `docker/docker-compose.test.yml` + `docker/.env.test.example` (automated testing), serta `docker/docker-compose.prod.yml` + `docker/.env.prod.example` (produksi tanpa kredensial hardcoded, fail-fast `${VAR:?}`). |
| **GitHub Actions CI** | Hanya 2 job (`frontend` build dan `backend` test/build + healthcheck) tanpa cache Cargo, tanpa fmt/clippy, tanpa Docker validation, dan tanpa integrasi runner FE/QA. | Diperluas menjadi 8 job dengan cache dependency, `--locked`, timeout, minimum permissions (`contents: read`), concurrency aman: `detect-runners`, `rust-fmt`, `rust-clippy`, `backend` (check, unit test, build, PG16 migration & API health), `frontend` (npm ci, tsc, build), `frontend-test` (conditional/wajib di integrasi), `qa-regression` (conditional/wajib di integrasi), dan `docker` (Compose validation, image build, non-root/FFmpeg check, isolated stack smoke check). |
| **Dokumentasi Operasional & Backup** | Belum ada dokumentasi operasional maupun skrip backup/restore. | Tersedia 5 runbook di `docs/infra/` (`SETUP.md`, `DEPLOYMENT.md`, `BACKUP-RESTORE.md`, `TROUBLESHOOTING.md`, `MONITORING.md`) serta skrip `docker/scripts/backup-postgres.sh` dan `docker/scripts/restore-postgres-test.sh`. |

---

## 2. Daftar Perubahan File

Seluruh perubahan tetap berada di dalam area kepemilikan jalur `INF` (tidak ada modifikasi pada `backend/`, `frontend/`, migrasi database, maupun file jalur AI lain):

- `docker-compose.yml` — Hardening stack development (loopback binding `127.0.0.1`, pertahankan volume `postgres_data`, tambah `workspaces_data`, `core-api`, `worker`, `frontend`, health checks, readiness ordering, non-root, log rotation).
- `.dockerignore` — Pengecualian `.git`, secret/env, `target/`, `node_modules/`, `workspaces/`, dan dokumentasi dari Docker build context.
- `docker/Dockerfile.backend` — Multi-stage build Rust (`builder` dengan layer caching dependency `--locked` → target `core-api` minimal non-root & target `worker` non-root dengan FFmpeg, fontconfig, dan Python 3).
- `docker/Dockerfile.frontend` — Multi-stage build Node 22 (`npm ci` + `npm run build`) → runtime `nginxinc/nginx-unprivileged:1.27-alpine` non-root.
- `docker/nginx/default.conf` — Konfigurasi SPA routing, reverse proxy `/api/` → `http://core-api:3001`, endpoint `/healthz`, dan security headers dasar.
- `docker/scripts/worker-healthcheck.sh` — Health check container worker (cek PID 1 `worker`, izin tulis workspace, dan TCP reachability PostgreSQL tanpa mencetak kredensial).
- `docker/scripts/backup-postgres.sh` — Backup logis PostgreSQL format custom terkompresi + checksum SHA-256 tanpa mencetak secret.
- `docker/scripts/restore-postgres-test.sh` — Restore verifikasi yang secara ketat menolak target database tanpa akhiran `_test`.
- `docker/docker-compose.test.yml` — Stack Compose terisolasi khusus automated testing (`automation_test` dengan `tmpfs`, port non-bentrok di `127.0.0.1`, zero paid API keys).
- `docker/docker-compose.prod.yml` — Stack Compose produksi dengan mandatory secret fail-fast (`${VAR:?}`), `data_net` internal-only, tanpa port publik DB/API, `mem_limit`, `pids_limit`, dan rotasi log.
- `docker/.env.dev.example`, `docker/.env.test.example`, `docker/.env.prod.example` — Template konfigurasi terpisah untuk dev, test, dan produksi.
- `.github/workflows/ci.yml` — Pembaruan workflow GitHub Actions CI dengan tetap mempertahankan pemeriksaan CI lama serta menyambungkan runner FE & QA secara jujur tanpa memalsukan status PASS.
- `docs/infra/SETUP.md` — Panduan setup lokal, profil env, startup, stop aman tanpa kehilangan data, dan stack uji terisolasi.
- `docs/infra/DEPLOYMENT.md` — Arsitektur single VPS, gerbang pra-deployment, prosedur release, rollback aplikasi & DB, serta contoh Caddy TLS.
- `docs/infra/BACKUP-RESTORE.md` — Prosedur backup PostgreSQL & `workspaces_data`, uji restore ke `*_test`, dan rekomendasi backup otomatis offsite.
- `docs/infra/TROUBLESHOOTING.md` — Diagnosis kegagalan PostgreSQL, `core-api`, `worker`, artefak workspace, FFmpeg/Linux, frontend proxy, dan CI.
- `docs/infra/MONITORING.md` — Pemantauan health check, CPU/RAM/PIDs (`docker stats`), storage/DB size, log, dan antrean tugas.
- `docs/progress/sprint2/infrastructure/SUMMARY.md` — Laporan progres Sprint 2 jalur `INF`.

---

## 3. Hasil Validasi & Kriteria Penerimaan

### A. Status Kriteria Sprint 2 (`docs/ai/ACCEPTANCE-CRITERIA.md`)

| ID | Status | Ringkasan Bukti |
| --- | --- | --- |
| **T11** | **PASS** | Port PostgreSQL dev terikat eksklusif ke `127.0.0.1` (`127.0.0.1:55433->5432/tcp` pada uji terisolasi; default `127.0.0.1:5432->5432/tcp`). Setelah `docker compose stop && docker compose up -d --wait` tanpa `-v`, baris uji di tabel `tasks` tetap bertahan (`1` baris) dan seluruh health check kembali `healthy`. |
| **T12** | **PASS** | `docker-compose.yml`, `docker/docker-compose.test.yml`, dan `docker/docker-compose.prod.yml` tervalidasi (`config --quiet` + fail-fast secret prod). Prosedur startup dan rollback terdokumentasi di `docs/infra/SETUP.md` dan `docs/infra/DEPLOYMENT.md`. File uji yang ditulis container `worker` ke `/app/backend/workspaces/<task_id>/sample-report.txt` berhasil didaftar dan diunduh melalui `core-api` (`/api/v1/tasks/:id/artifacts`) dan proxy `frontend`, sementara penulisan dari `core-api` ditolak oleh mount `:ro`. Kendala runtime Linux (ketergantungan `python`, font `drawtext`, absennya `edge_tts`, batas `tmpfs`) terdokumentasi eksplisit di `docs/infra/TROUBLESHOOTING.md`. |
| **T13** | **BLOCKED** | Pemeriksaan CI lama (`backend` compile/unit test/build/PG16 health + `frontend` build) dan pemeriksaan baru INF (`rust-clippy`, `docker` validation/build/smoke) telah disiapkan dan tervalidasi lokal. Namun `T13` **belum dapat dinyatakan PASS** di branch `sprint2/infrastructure` karena: (1) runner `npm test` dari jalur FE (`S2-10`) belum ada di `frontend/package.json` (`frontend-test` berstatus `skipped`/UNVERIFIED), (2) runner QA `tests/sprint2/run.py` (`S2-08`/`S2-09`) belum ada (`qa-regression` berstatus `skipped`/UNVERIFIED), dan (3) 4 file Rust existing belum lolos `cargo fmt --all -- --check` (perlu perbaikan di jalur BE). |

### B. Rincian Validasi Wajib yang Dijalankan

Seluruh pengujian stateful dijalankan menggunakan project Compose uji terisolasi (`-p inf_s2_val` dan `-p inf_s2_test_smoke`) dengan port loopback uji bebas (`55433`, `55434`, `13011`, `13012`, `18080`) serta data sintetis — tanpa menyentuh volume atau environment pengguna.

| No | Validasi | Perintah Ringkas | Exit Code | Status | Hasil Aktual |
| --- | --- | --- | --- | --- | --- |
| 1 | Compose config validation (dev, test, prod fail-fast & valid) | `docker compose -f docker-compose.yml config --quiet` (+ `test` & `prod`) | `0` | **PASS** | Semua schema valid; `docker-compose.prod.yml` menolak config jika secret wajib belum diset. |
| 2 | Docker image build (multi-stage + cache) | `docker compose -p inf_s2_val build` | `0` | **PASS** | 3 image berhasil dibangun (`core-api`: 146 MB, `frontend`: 74.3 MB, `worker`: 828 MB); stage builder Rust dipakai ulang via cache antara `core-api` dan `worker`. |
| 3 | Isolated stack startup (`--wait`) & readiness order | `docker compose -p inf_s2_val up -d --wait` | `0` | **PASS** | Urutan startup otomatis terjaga: `postgres` → `core-api` → `worker` & `frontend`; keempat container berstatus `healthy`. |
| 4 | Loopback binding, non-root UID & FFmpeg tooling | `docker compose ps`, `id -u`, `ffmpeg -version`, `ffprobe -version`, `python --version`, `fc-list` | `0` | **PASS** | Semua port host terikat `127.0.0.1`; `core-api` UID `10001`, `worker` UID `10001`, `frontend` UID `101`; worker memiliki `ffmpeg`/`ffprobe` 5.1.9, `Python` 3.11.2, dan font DejaVu. |
| 5 | PostgreSQL readiness query | `pg_isready` & `psql -c "SELECT 1, current_database();"` | `0` | **PASS** | `/run/postgresql:5432 - accepting connections`; output `1|automation`. |
| 6 | Core API health endpoint (langsung & via Nginx proxy) | `curl -fsS http://127.0.0.1:13011/api/v1/health` & `:18080/api/v1/health` | `0` | **PASS** | Keduanya mengembalikan `{"db":"connected","status":"ok"}`. |
| 7 | Frontend HTTP response | `curl -fsS http://127.0.0.1:18080/` & `/healthz` | `0` | **PASS** | `GET /` HTTP `200`; `GET /healthz` HTTP `200` (`ok`). |
| 8 | Worker activity check | `docker compose logs worker` & `exec worker /usr/local/bin/worker-healthcheck.sh` | `0` | **PASS** | Log memuat `INFO worker: worker started`; healthcheck script lulus (exit `0`). |
| 9 | Shared workspace + API artifact read + `:ro` check | Tulis file dari `worker` → cek `:ro` di `core-api` → `GET /api/v1/tasks/:id/artifacts` & unduh via proxy | `0` | **PASS** | `core-api` menolak penulisan (`:ro`), mendaftar `sample-report.txt` (38 bytes), dan melayani unduhan persis `artifact-verified-from-worker-sprint2`. |
| 10 | Restart persistence test (tanpa `-v`) | `docker compose -p inf_s2_val stop && up -d --wait` + cek DB & artefak | `0` | **PASS** | Baris `tasks` tetap `1`, artefak workspace tetap terbaca dari `core-api`, seluruh 4 service kembali `healthy`. |
| 11 | Backup & restore ke DB uji terisolasi | `backup-postgres.sh`, negative guard `restore-postgres-test.sh ... automation`, positive restore ke `automation_restore_test` | `0` | **PASS** | Backup 18.488 bytes + SHA-256 valid; target non-`_test` ditolak; restore ke `automation_restore_test` memulihkan 8/8 tabel dan baris divisi `Sprint2 Infra Validation`. |
| 12 | Test Compose stack smoke check | `docker compose -p inf_s2_test_smoke -f docker/docker-compose.test.yml up -d --no-build --wait` | `0` | **PASS** | `postgres_test`, `core-api`, `worker` semuanya `healthy`; `/api/v1/health` mengembalikan `{"db":"connected","status":"ok"}`. |
| 13 | Backend unit tests (`backend/`) | `cargo test --workspace --locked` | `0` | **PASS** | 10/10 unit tests lulus (`shared`: 5, `tokio-cron-scheduler`: 1, `worker`: 4, `core-api`: 0). |
| 14 | Rust Clippy (`backend/`) | `cargo clippy --workspace --locked` | `0` | **PASS** | Lulus untuk target lib/bin (4 warning di `worker`, 1 di `vendor/tokio-cron-scheduler`). Catatan: `--all-targets` gagal di test target `shared/src/llm.rs:589` (`clippy::unused_io_amount`). |
| 15 | Rust formatting (`backend/`) | `cargo fmt --all -- --check` | `1` | **FAIL (BE)** | Terdapat 4 diff formatting pada kode Rust existing (`worker/src/main.rs`, `render_short_video.rs`, `workspace_run_command.rs`) di luar batas tulis INF. |
| 16 | Frontend automated tests (`S2-10`) & QA runner (`S2-08`/`S2-09`) | Cek keberadaan `frontend/package.json#scripts.test` & `tests/sprint2/run.py` | — | **BLOCKED** | Belum tersedia pada branch ini; CI akan mengeksekusinya otomatis saat merge di integrasi dan mewajibkannya di `main`/`integration/*`. |

---

## 4. Hasil Build, Startup & Footprint Resource

Snapshot `docker stats --no-stream` saat stack `inf_s2_val` berjalan dalam kondisi idle setelah migrasi dan uji artefak:

| Container | Image Size | Status | CPU % | RAM Usage | PIDs | Port Loopback |
| --- | --- | --- | --- | --- | --- | --- |
| `postgres` | `postgres:16-alpine` | `healthy` | `0.19%` | `45.02 MiB` | `10` | `127.0.0.1:55433->5432` |
| `core-api` | `146 MB` | `healthy` | `0.00%` | `1.84 MiB` | `6` | `127.0.0.1:13011->3001` |
| `worker` | `828 MB` | `healthy` | `0.11%` | `1.23 MiB` | `5` | *(internal only)* |
| `frontend` | `74.3 MB` | `healthy` | `0.00%` | `4.37 MiB` | `5` | `127.0.0.1:18080->8080` |

Total konsumsi RAM backend (`core-api` + `worker`) saat idle hanya **~3.1 MiB** (jauh di bawah target PRD `<50 MB`).

---

## 5. Risiko Tersisa

1. **Belum Siap Dibuka ke Internet Publik (Blocker Aplikasi dari Sprint 1):** Meskipun layer container, port binding, dan environment produksi sudah di-hardening, `core-api` belum memiliki autentikasi/otorisasi API dan pembatasan CORS (`INF-002`), API key/token di DB belum terenkripsi (`INF-003`), serta eksekusi tool worker masih perlu isolasi/proteksi SSRF (`INF-004`). Deployment publik tetap harus ditahan sampai kontrol tersebut selesai.
2. **Ketergantungan Compile-Time Path Workspace (`INF-001`):** Karena kode Rust tidak boleh diubah oleh jalur INF, shared workspace saat ini mengandalkan kecocokan `WORKDIR /app/backend` + direktori anchor `/app/backend/crates/shared` agar `env!("CARGO_MANIFEST_DIR")` resolve ke `/app/backend/workspaces`. Path ini berjalan baik pada image saat ini, tetapi perlu dipindahkan ke env var runtime `WORKSPACES_DIR` oleh BE agar tidak rapuh terhadap perubahan struktur build.
3. **Verifikasi CI Gabungan (`T13`) Masih Tertunda:** `rust-fmt` pada CI akan gagal sampai BE memformat 4 file Rust existing, dan `frontend-test` serta `qa-regression` baru dapat diverifikasi penuh setelah keempat branch Sprint 2 digabungkan ke branch integrasi.

---

## 6. Kebutuhan Perubahan dari Jalur Lain

### Untuk Backend (`sprint2/backend`)
1. **Dukungan `WORKSPACES_DIR` (`INF-001`):** Perbarui `backend/crates/shared/src/workspace.rs` agar membaca `std::env::var("WORKSPACES_DIR")` (env ini sudah disuntikkan ke `core-api` dan `worker` dengan nilai `/app/backend/workspaces`).
2. **Perbaikan `cargo fmt`:** Jalankan `cargo fmt --all` pada `backend/` (memperbaiki 4 diff di `worker/src/main.rs`, `render_short_video.rs`, `workspace_run_command.rs`) agar job CI `rust-fmt` lulus.
3. **Perbaikan `clippy` target test:** Perbaiki `stream.read(&mut request)` di `backend/crates/shared/src/llm.rs:589` (`clippy::unused_io_amount`) serta 4 warning clippy di `worker` agar CI `rust-clippy` nantinya bisa ditingkatkan menjadi `--all-targets`.
4. **Hardening Pra-Publik:** Selesaikan autentikasi API + `CORS_ALLOWED_ORIGINS` (`INF-002`), enkripsi secret DB (`INF-003`), dan isolasi tool/SSRF (`INF-004`) sebelum eksposur publik.

### Untuk Frontend (`sprint2/frontend`)
1. **Runner `npm test` (`S2-10`):** Tambahkan script `test` non-interaktif di `frontend/package.json` agar job CI `frontend-test` aktif secara otomatis pada branch integrasi.
2. **Kompatibilitas Reverse Proxy `/api/v1`:** Pastikan default `VITE_API_BASE_URL=/api/v1` tidak tertimpa cache `localStorage['acc_api_base_url']` lama saat berpindah origin/domain container.

### Untuk QA (`sprint2/qa`)
1. **Runner `tests/sprint2/run.py` (`S2-08`/`S2-09`):** Pastikan runner menerima `TEST_DATABASE_URL` dari environment CI (`postgres://ci:ci_only@127.0.0.1:5432/automation_test`) dan binary dari `backend/target/debug/` sesuai `docs/ai/TESTING.md`.
