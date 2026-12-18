# Laporan Audit Infrastruktur & Kesiapan Production — Sprint 1 (Jalur INF)

| Atribut | Nilai |
| --- | --- |
| **Jalur / Peran** | Infrastructure (`INF`) — Principal DevOps Engineer & Infrastructure Architect |
| **Repositori** | `MochParhand/automation` |
| **Branch Laporan** | `sprint1/infrastructure` (dibuat dari `setup/ai-sprint-1`) |
| **Base Commit SHA** | `d90b7bf1ecbba299f027600d3d8477e45d694a82` |
| **Status Pekerjaan** | **SELESAI** (Audit Infrastruktur & Kesiapan Production Sprint 1 — *read-only*) |
| **Versi Toolchain VM** | Rust `1.100.0` / Cargo `1.100.0`, Node `v22.23.5` / npm `12.2.2`, Python `3.12.16`, Docker `29.10.0` / Compose `v5.8.0` |
| **Keamanan Publikasi** | Laporan ini telah disanitasi untuk repositori publik: tanpa credential, token, API key, data pribadi, maupun detail eksploitasi sensitif (rincian keamanan sensitif disampaikan privat kepada pemilik repositori). |

> **Pemisahan Sumber Bukti**:
> - **Bukti Kode**: Seluruh temuan file dan baris diverifikasi langsung dari repositori pada commit `d90b7bf1ecbba299f027600d3d8477e45d694a82`.
> - **Hasil Testing Aktual**: Hanya verifikasi lingkungan & inspeksi statis yang dijalankan. Build Rust, build container, uji beban, dan deployment **tidak dijalankan** sesuai batasan Sprint 1.
> - **Estimasi Arsitektur**: Sizing CPU/RAM/disk dan integrasi target (Hermes, n8n, LiteLLM, Caddy, pgvector) merupakan estimasi teknik berdasarkan profil runtime standar masing-masing komponen dan perilaku kode saat ini.

---

## 0. Ringkasan Koordinasi Proyek (Status, Hasil Testing, Prioritas & Dependensi)

### 0.1 Status Pekerjaan
- **Status**: **SELESAI** untuk seluruh cakupan audit jalur Infrastructure (`INF`) Sprint 1.
- **Keputusan Kesiapan Production**: **NOT READY (Blokir P0)** — terdapat 7 temuan `P0` yang wajib diselesaikan sebelum deployment ke Single VPS Ubuntu Server.

### 0.2 Pekerjaan yang Selesai
- Verifikasi lingkungan remote VM (repositori terhubung, branch/SHA, ketersediaan Rust/Node.js/Python/Docker, akses baca file repositori).
- Audit statis menyeluruh pada 20 area infrastruktur: arsitektur saat ini, kesiapan Docker/containerisasi, dependensi layanan, kompatibilitas Linux, konfigurasi environment, port matrix, persistensi PostgreSQL + `pgvector`, backup & DR, health check, estimasi resource 4 vCPU / 8 GB RAM, logging & monitoring, CI/CD, manajemen secret, isolasi worker, integrasi Hermes/n8n/LiteLLM, skalabilitas, dan SPOF.
- Penyusunan 18 temuan terstruktur (`INF-001` s.d. `INF-018`) lengkap dengan prioritas (`P0`/`P1`/`P2`/`P3`), bukti lokasi file, rekomendasi perbaikan, dan *acceptance criteria*.
- Penyusunan diagram arsitektur Mermaid (*As-Is* & *To-Be*), tabel estimasi resource & spesifikasi VPS, port/network matrix, evaluasi integrasi Hermes/n8n/LiteLLM, checklist hardening Ubuntu, dan strategi RPO/RTO + runbook DR.

### 0.3 Pekerjaan yang Belum Selesai (Di Luar Cakupan Audit Baca-Saja Sprint 1)
- Implementasi perubahan kode aplikasi (`WORKSPACES_DIR`, autentikasi API, CORS berbasis env, graceful shutdown `SIGTERM`, heartbeat lease worker, hardening outbound HTTP/subprocess) -> **Sprint 2 (kolaborasi dengan tim Backend)**.
- Pembuatan artefak infrastruktur (`Dockerfile.api`, `Dockerfile.worker`, `Dockerfile.frontend`, `.dockerignore`, `docker-compose.prod.yml`, `Caddyfile`, init SQL `pgvector` multi-DB, skrip backup offsite) -> **Sprint 2**.
- Uji build container end-to-end, uji smoke runtime Linux (`ffmpeg` + `fontconfig` + `edge_tts` + `pgvector`), dan benchmark konsumsi RAM/CPU aktual pada VPS uji -> **Sprint 2–3 (kolaborasi dengan tim QA)**.

### 0.4 Hasil Testing Aktual
| Pemeriksaan / Perintah | Direktori | Exit Code | Status & Hasil Aktual |
| --- | --- | --- | --- |
| `git rev-parse HEAD`, `git branch -a`, `git status --short` | Root repo | `0` | **LULUS** — base SHA `d90b7bf1ecbba299f027600d3d8477e45d694a82` pada `setup/ai-sprint-1`, working tree awal bersih. |
| Verifikasi toolchain (`rustc`, `cargo`, `node`, `npm`, `python3`, `docker`, `docker compose`, `docker info`) | Root repo | `0` | **LULUS** — semua toolchain tersedia dan Docker daemon aktif (`29.10.0`). |
| Pemindaian statis env var, port, konfigurasi Compose, migrasi SQL, CI, backend & frontend (`rg`, `find`, pembacaan file) | Root repo | `0` | **LULUS** — 18 temuan terverifikasi langsung dari kode sumber. |
| Build Rust (`cargo check`/`cargo test`), Build Docker Image, Runtime Container Test, Load/Stress Test, Live Deployment | N/A | N/A | **TIDAK DIJALANKAN (Out of Scope / Dilarang pada Audit Baca-Saja Sprint 1)** — sesuai aturan sprint agar tidak menjalankan build Rust/deployment/layanan berbayar. |

### 0.5 Ringkasan Distribusi Prioritas Temuan
| Prioritas | Jumlah | Daftar ID Temuan |
| --- | --- | --- |
| **P0 (Blocker Production)** | 7 | `INF-001`, `INF-002`, `INF-003`, `INF-004`, `INF-005`, `INF-006`, `INF-009` |
| **P1 (Kritis Operasional & Integrasi)** | 8 | `INF-007`, `INF-008`, `INF-010`, `INF-011`, `INF-012`, `INF-013`, `INF-014`, `INF-018` |
| **P2 (Skalabilitas, CI/CD & Ketahanan)** | 3 | `INF-015`, `INF-016`, `INF-017` |
| **P3 (Enhancement Minor)** | 0 | *(Belum dipisahkan; seluruh temuan berdampak langsung pada kesiapan production)* |

### 0.6 Kendala dan Dependensi Lintas Tim
- **Dependensi ke Backend (Codex CLI)**: Perubahan kode dibutuhkan untuk `WORKSPACES_DIR` (`INF-001`), autentikasi & CORS berbasis env (`INF-002`), enkripsi/pemindahan secret DB (`INF-003`), hardening env/network worker (`INF-004`), kompatibilitas `python3`/font Linux (`INF-007`), graceful shutdown + worker healthcheck (`INF-010`), lease heartbeat (`INF-011`), JSON logging + `TraceLayer` (`INF-013`), serta paginasi/HTTP Range/streaming upload (`INF-015`).
- **Dependensi ke Frontend (Gemini IDE)**: Penyelarasan build-time `VITE_API_BASE_URL=/api/v1` + `navigateFallbackDenylist` Workbox (`INF-012`), serta reduksi polling N+1 setiap 4 detik (`INF-015`).
- **Dependensi ke QA (Codex Cloud)**: Validasi *acceptance criteria* container Linux, uji `render_short_video` di Ubuntu container, uji restore backup PostgreSQL + `pgvector`, dan verifikasi proteksi autentikasi/CORS.
- **Dependensi ke Software Architect (ChatGPT)**: Penetapan kontrak API/auth internal antara `worker`/`core-api` dengan **Hermes Agent** dan **n8n**, keputusan skema autentikasi pengguna (OIDC/Authelia vs JWT internal), serta persetujuan anggaran tier VPS (8 GB MVP vs 16 GB Production) dan penyedia object storage offsite (S3/R2/B2).
- **Kendala Audit Saat Ini**: Tidak ada akses ke VPS produksi target maupun kredensial layanan eksternal sehingga angka pemakaian RAM/CPU di Bagian 5 merupakan estimasi arsitektur yang perlu dikalibrasi pada tahap staging.

---

## 1. Ringkasan Eksekutif

Status kesiapan production infrastruktur saat ini adalah **NOT READY (Blokir P0)**.

Repositori saat ini masih berada pada tahap **prototipe pengembangan lokal (local dev)**: satu-satunya definisi container adalah `postgres:16-alpine` di `docker-compose.yml`. Belum ada `Dockerfile` untuk `core-api`, `worker`, maupun `frontend`, belum ada reverse proxy (`Caddy`), belum ada `pgvector`, serta belum ada definisi integrasi untuk `LiteLLM`, `n8n`, maupun `Hermes Agent`.

Selain ketiadaan artefak containerisasi, terdapat **enam penghambat kritis (`P0`)** langsung di lapisan aplikasi/runtime yang akan menyebabkan kegagalan operasional atau risiko keamanan tinggi bila langsung dipindahkan ke Single VPS Ubuntu Server:
1. **Path workspace hardcoded pada waktu kompilasi** (`env!("CARGO_MANIFEST_DIR")`) di `backend/crates/shared/src/workspace.rs`, memutus akses artefak antara container `core-api` dan `worker`.
2. **Nihil autentikasi API + kebijakan CORS terbuka (`Any`)** di `core-api` bersamaan dengan penyimpanan kredensial integrasi tanpa enkripsi tingkat aplikasi di PostgreSQL.
3. **Isolasi eksekusi worker belum memenuhi standar produksi** pada `workspace_run_command.rs` (belum ada sandbox OS, filter environment berbasis denylist parsial, dan validasi tujuan HTTP outbound belum membatasi alamat jaringan non-publik).
4. **Port PostgreSQL `5432` dipublikasikan ke semua antarmuka (`0.0.0.0`)** dengan kredensial bawaan non-produksi yang hardcoded di `docker-compose.yml` (Docker melewati aturan UFW default).
5. **Ketiadaan seluruh lapisan containerisasi, reverse proxy TLS, dan kompatibilitas Linux container** (`python` vs `python3`, font `drawtext` FFmpeg, `edge_tts`, `ffprobe`, tanpa graceful shutdown `SIGTERM`).
6. **Nihil mekanisme backup, retensi disk artefak video, dan disaster recovery** (`RPO = tak terhingga`, disk VPS rawan penuh oleh file video/log).

Dari sisi kapasitas, target awal **Single VPS 4 vCPU / 8 GB RAM** **layak untuk fase MVP terkendali** *hanya jika* diterapkan batas memori (`mem_limit`) ketat per container, swap 4 GB, offloading video generation ke cloud, pruning eksekusi n8n, dan pembatasan konkurensi worker/LiteLLM. Untuk menjalankan seluruh stack target (`PostgreSQL + pgvector` + `LiteLLM` + `n8n` + `Hermes` + `Rust API/Worker` + `Caddy`) secara bersamaan tanpa risiko OOM killer, **rekomendasi produksi aman adalah 4–8 vCPU / 16 GB RAM**.

---

## 2. Diagram Arsitektur

### 2.1 Arsitektur Saat Ini (As-Is)

```mermaid
flowchart LR
    Browser["Browser / Mobile PWA\n(Vite Dev :5173)"] -->|"HTTP localhost:3001/api/v1\nTanpa Auth, CORS Any"| API["Rust core-api\n(Host Process :3001)"]
    API -->|"SQLx Pool (10)"| PG[("Docker postgres:16-alpine\n0.0.0.0:5432\n(Tanpa pgvector)")]
    Worker["Rust worker\n(Host Process, 1 loop)"] -->|"Poll 3s + Cron 1s\nSQLx Pool (10)"| PG
    Worker -->|"Tulis artefak\nCARGO_MANIFEST_DIR/../../workspaces"| FS[("Local Host Disk\nbackend/workspaces/")]
    API -->|"Baca artefak\nCARGO_MANIFEST_DIR/../../workspaces"| FS
    Worker -->|"Direct API Calls\n(No Gateway)"| ExtAI["Gemini / OpenAI / Claude"]
    Worker -->|"Fal.ai / Pixabay / Openverse\nEdge-TTS / YouTube / Webhook"| ExtTools["External APIs & FFmpeg Lokal"]
```

### 2.2 Arsitektur Target Production — Single VPS Ubuntu Server (To-Be)

```mermaid
flowchart TB
    Internet["Pengguna Mobile PWA & Webhook Eksternal\n(HTTPS 443 / HTTP 80)"] --> FW["Host Firewall UFW + DOCKER-USER\n(Hanya 80, 443, SSH Terbatas)"]
    FW --> Caddy["Caddy Reverse Proxy\nAuto-TLS, Security Headers,\nRate Limit, Auth Gate"]

    subgraph EdgeNet["Docker Network: edge_net (Public Ingress)"]
        Caddy
    end

    subgraph AppNet["Docker Network: app_net (Internal App Plane)"]
        PWA["React TS PWA Static Bundle\n(Dilayani Caddy / Nginx-unprivileged)"]
        CoreAPI["Rust core-api (:3001)\nAuth + CORS Terbatas + /health"]
        Worker["Rust worker (Non-root)\nHeartbeat Lease + Graceful SIGTERM"]
        LiteLLM["LiteLLM Gateway (:4000)\nRouting, Budget, Retry, Metrics"]
        N8N["n8n Community (:5678)\nWorkflow & Webhook Automation"]
        Hermes["Hermes Agent (:8080)\nAutonomous Agent Runtime"]
    end

    subgraph SandboxNet["Docker Network: sandbox_net (Isolated / No Internal Access)"]
        Runner["Isolated Command / Media Runner\n(Optional Phase 2: Egress-filtered)"]
    end

    subgraph DataNet["Docker Network: data_net (Internal Only, No Internet)"]
        PG[("PostgreSQL 16 + pgvector (:5432)\nDB Terpisah: app, litellm, n8n, hermes")]
        VolWS[("Shared Volume / Object Storage\n/data/workspaces (TTL Cleanup)")]
        Backup["Backup Sidecar / Systemd Timer\npg_dump terenkripsi + Restic -> S3/R2"]
    end

    Caddy -->|"/ -> Static PWA"| PWA
    Caddy -->|"/api/v1/* -> Auth Verified"| CoreAPI
    Caddy -->|"/n8n/* (Protected)"| N8N

    CoreAPI --> PG
    CoreAPI --> VolWS
    Worker --> PG
    Worker --> VolWS
    Worker -->|"OpenAI-Compatible API"| LiteLLM
    Worker -->|"Signed Webhook"| N8N
    Worker -->|"Internal Auth API"| Hermes
    Worker -.->|"Command Execution"| Runner
    Worker -->|"Cloud Video Gen (Fal.ai)\n& YouTube OAuth"| CloudMedia["Cloud Video Gen & External Services"]

    LiteLLM --> PG
    LiteLLM -->|"Centralized Provider Keys"| ExtLLM["External AI Providers\n(OpenAI / Gemini / Anthropic)"]
    N8N --> PG
    Hermes --> PG
    Hermes --> LiteLLM

    Backup --> PG
    Backup --> VolWS
    Backup -->|"Encrypted Offsite Sync"| Offsite[("Object Storage Offsite\n(S3 / Cloudflare R2 / B2)")]
```

---

## 3. Matriks Evaluasi 20 Area Audit Infrastruktur

| # | Area Audit | Status | Bukti Utama di Repositori | Ringkasan Gap Kesiapan Production |
| --- | --- | --- | --- | --- |
| 1 | Current infrastructure architecture | **Merah** | `docker-compose.yml`, `.github/workflows/ci.yml` | Hanya ada container `postgres:16-alpine`; layanan app/worker/FE belum terkontainerisasi. |
| 2 | Docker & containerization readiness | **Merah** | `backend/crates/shared/src/workspace.rs:7-11`, `backend/crates/worker/Cargo.toml:15` | Tidak ada `Dockerfile`/`.dockerignore`; `CARGO_MANIFEST_DIR` memblokir multi-stage container; vendor crate wajib masuk build context. |
| 3 | Service dependencies | **Merah** | `backend/crates/core-api/src/main.rs:84-85`, `backend/crates/worker/src/main.rs:28` | Tidak ada retry koneksi DB saat startup pada `worker`; migrasi dijalankan langsung oleh `core-api` tanpa mekanisme lock/init terpisah. |
| 4 | Linux compatibility | **Merah** | `render_short_video.rs:319,502-506`, `workspace_run_command.rs:33`, `scripts/get_youtube_token.py:84` | Memanggil binary `python` (bukan `python3`), bergantung pada font sistem untuk FFmpeg `drawtext`, butuh `edge_tts` & FFmpeg >= 5.1 (`gradients`), script OAuth butuh browser lokal. |
| 5 | Environment configuration | **Oranye** | `.env.example`, `core-api/src/main.rs:76-77`, `frontend/src/lib/api.ts:23-26` | `.env.example` hanya mendokumentasikan 5 dari 14+ env var; `VITE_API_BASE_URL` dibakar saat build & di-cache di `localStorage`. |
| 6 | Port configuration | **Merah** | `docker-compose.yml:9`, `core-api/src/main.rs:119-120` | Port `5432:5432` terbuka ke `0.0.0.0`; tidak ada rencana isolasi jaringan internal & port matrix produksi. |
| 7 | Database persistence | **Oranye** | `docker-compose.yml:3,10-11`, `migrations/20261217000000_init.sql` | Volume `postgres_data` ada, namun image belum menyertakan `pgvector`, tanpa tuning memori, tanpa pemisahan DB per layanan target, dan tanpa retensi disk `workspaces/`. |
| 8 | Backup & recovery | **Merah** | Seluruh repo (nihil artefak backup) | Tidak ada `pg_dump` terjadwal, WAL archiving, backup `workspaces/`, enkripsi backup, maupun uji restore. |
| 9 | Health checks | **Oranye** | `docker-compose.yml:12-16`, `core-api/src/main.rs:126-129`, `worker/src/main.rs` | `postgres` dan `core-api` punya healthcheck dasar, namun `worker` tidak punya healthcheck/liveness sama sekali; `core-api` belum memisahkan liveness vs readiness. |
| 10 | Resource requirements | **Oranye** | `docker-compose.yml`, `render_short_video.rs`, `youtube_upload.rs:131` | Tidak ada `mem_limit`/`cpus`; 8 GB RAM ketat untuk full stack + FFmpeg + `pgvector` HNSW + Hermes + n8n + LiteLLM tanpa pembatasan cgroup & swap. |
| 11 | Logging & monitoring | **Merah** | `core-api/src/main.rs:78-83`, `worker/src/main.rs:22-27`, `backend/Cargo.toml:18` | Log teks biasa (non-JSON), `TraceLayer` tidak dipasang, tanpa rotasi log Docker, tanpa `/metrics` Prometheus, tanpa alerting antrean/error. |
| 12 | CI/CD readiness | **Kuning** | `.github/workflows/ci.yml` | CI menguji build FE & test/build BE + healthcheck `core-api`, namun tidak membangun/scan Docker image, tidak menguji `worker`, dan tidak ada pipeline CD/rollback. |
| 13 | Secret management | **Merah** | `migrations/20261217000001_provider_api_key.sql`, `settings.rs:104`, `core-api/src/main.rs:113-118` | API key & token Telegram disimpan plaintext di DB; API tanpa autentikasi; kredensial default di compose; denylist env var bocor. |
| 14 | Worker isolation | **Merah** | `workspace_run_command.rs:33-95`, `webhook_post.rs`, `tools/mod.rs:78-105`, `worker/src/main.rs:77` | Eksekusi CLI tanpa sandbox OS/network; celah SSRF ke jaringan internal; tidak ada heartbeat lease 10 menit -> risiko eksekusi ganda. |
| 15 | Kesiapan integrasi Hermes | **Merah** | Seluruh repo (0 referensi) | Belum ada service compose, kontrak API/auth internal, isolasi resource, maupun skema memori `pgvector`. |
| 16 | Kesiapan integrasi n8n | **Oranye** | `webhook_post.rs`, `notifications.rs:65-83`, `settings.rs:86-94` | Outbound webhook dasar ada, namun tanpa HMAC/Bearer auth, tanpa service compose, tanpa pruning eksekusi, dan tanpa inbound callback terautentikasi. |
| 17 | Kesiapan integrasi LiteLLM | **Kuning** | `shared/src/llm.rs:105-130,309-318,432-438` | Adapter `openai_compatible` sudah cocok secara protokol, namun belum ada service/config LiteLLM, masih ada jalur direct-key, dan kalkulasi biaya belum sinkron dengan spend LiteLLM. |
| 18 | Scalability & performance | **Oranye** | `frontend/src/App.tsx:129-157,234-250`, `core-api/src/main.rs:468-500,680-716`, `worker/src/main.rs:33,48-72` | Polling 4 detik memicu badai request N+1 artefak & query messages tanpa paginasi; cron polling 1 query/detik; `download_artifact` tanpa HTTP Range; `youtube_upload` baca 25 MB ke RAM. |
| 19 | Single point of failure | **Merah** | `docker-compose.yml`, `worker/src/main.rs`, `workspace.rs` | Single VPS, single PostgreSQL untuk semua komponen, single worker, artefak di disk lokal, scraping DuckDuckGo & Edge-TTS non-resmi. |
| 20 | Disaster recovery | **Merah** | Seluruh repo | Belum ada runbook DR, target RPO/RTO, otomasi provisioning (IaC), maupun cadangan offsite terenkripsi. |

---

## 4. Daftar Temuan Audit Infrastruktur

### INF-001 — Path Workspace Hardcoded Menggunakan `env!("CARGO_MANIFEST_DIR")` Memblokir Containerisasi
- **Severity**: `P0`
- **Kategori**: Docker & containerization readiness, Service dependencies
- **Bukti Lokasi File**:
  - `backend/crates/shared/src/workspace.rs:7-11`
  - `backend/crates/core-api/src/main.rs:657,686`
  - `backend/crates/worker/src/main.rs:112`
  - `backend/crates/worker/src/tools/workspace_write_file.rs:30`
  - `backend/crates/worker/src/tools/workspace_run_command.rs:55`
  - `backend/crates/worker/src/tools/render_short_video.rs:387,393-394,513,608`
  - `backend/crates/worker/src/tools/youtube_upload.rs:83`
- **Permasalahan**: Fungsi `workspace::root()` menghitung lokasi direktori artefak dari makro compile-time `env!("CARGO_MANIFEST_DIR")` (`PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").join("workspaces")`). Pada build Docker multi-stage, nilai ini membeku menjadi path direktori builder (mis. `/build/crates/shared/../../workspaces`) dan tidak dapat diarahkan ke named volume bersama via environment variable.
- **Dampak**: Di container runtime (terpisah antara `core-api` dan `worker`), `worker` akan gagal menulis file (izin/path tidak ada) atau menulis ke layer writable ephemeral container, sementara `core-api` mengembalikan `404` saat melayani `/api/v1/tasks/:task_id/artifacts/*filename`.
- **Rekomendasi**: Ubah `workspace::root()` agar membaca `WORKSPACES_DIR` dari environment variable (dengan fallback lokal saat dev), lalu mount satu Docker volume bersama (mis. `/var/lib/automation/workspaces`) ke `worker` (`rw`) dan `core-api` (`ro`).
- **Acceptance Criteria**:
  - `WORKSPACES_DIR=/data/workspaces` dapat dikonfigurasi saat runtime tanpa kompilasi ulang.
  - File yang dibuat container `worker` langsung terbaca dan dapat diunduh lewat container `core-api` yang me-mount volume secara `read-only`.
  - Artefak tetap bertahan setelah `docker compose down && docker compose up -d`.

---

### INF-002 — Nihil Autentikasi/Otorisasi API & Kebijakan CORS Terbuka pada Endpoint Administratif
- **Severity**: `P0`
- **Kategori**: Secret management, Current infrastructure architecture
- **Bukti Lokasi File**:
  - `backend/crates/core-api/src/main.rs:87-118` (`CorsLayer` dengan origin/method/header `Any`)
  - `backend/crates/core-api/src/main.rs:205-293` (`/providers`, `/test-llm`)
  - `backend/crates/core-api/src/settings.rs:15-115` (`GET/PUT /settings`)
  - `backend/crates/core-api/src/main.rs:502-583` (`/commands`, `/action`)
  - `backend/crates/core-api/src/main.rs:652-716` (`/artifacts`)
- **Permasalahan**: Seluruh endpoint `/api/v1/*` belum memiliki middleware autentikasi/otorisasi dan mengizinkan seluruh origin lintas-domain (`Any`). Endpoint ini mencakup operasi konfigurasi provider, pengaturan notifikasi, pengiriman perintah agen, dan akses artefak tugas.
- **Dampak**: Jika diekspos ke internet melalui reverse proxy sebelum proteksi dipasang, layanan tidak terlindungi dari akses tidak sah terhadap konfigurasi, kuota AI, maupun artefak tugas. *(Rincian penilaian risiko sensitif disampaikan privat kepada pemilik repositori.)*
- **Rekomendasi**:
  1. Batasi `CORS_ALLOWED_ORIGINS` secara eksplisit ke domain produksi PWA (tanpa wildcard `Any`).
  2. Terapkan autentikasi berlapis: autentikasi di `core-api` (Bearer JWT/session token atau API key bertingkat) serta proteksi di Caddy (mis. Authelia/Authentik/OIDC atau mTLS/Tailscale untuk akses admin/n8n/Hermes).
- **Acceptance Criteria**:
  - Request tanpa kredensial valid ke seluruh endpoint `/api/v1/*` selain `/api/v1/health` mengembalikan `401 Unauthorized`.
  - Header `Access-Control-Allow-Origin` hanya mengizinkan domain produksi yang dikonfigurasi di `CORS_ALLOWED_ORIGINS`.

---

### INF-003 — Penyimpanan Kredensial Tanpa Enkripsi Aplikasi di PostgreSQL & Kredensial Default di Docker Compose
- **Severity**: `P0`
- **Kategori**: Secret management, Database persistence
- **Bukti Lokasi File**:
  - `backend/crates/core-api/migrations/20261217000001_provider_api_key.sql:1-3` (kolom kunci API pada tabel `llm_providers`)
  - `backend/crates/core-api/migrations/20261217000002_settings.sql:1-5` (tabel `settings`)
  - `backend/crates/core-api/src/main.rs:217-221,273-277`
  - `backend/crates/core-api/src/settings.rs:104-105`
  - `docker-compose.yml:5-7` (kredensial bawaan non-produksi yang hardcoded)
  - `scripts/get_youtube_token.py:28-38,113` (penulisan token OAuth ke `.env` tanpa pengaturan izin file `0600`)
- **Permasalahan**: Kredensial integrasi (kunci provider LLM dan token bot notifikasi) disimpan tanpa enkripsi tingkat aplikasi di database, menyimpang dari rancangan awal di `prd.md:26`. Selain itu, `docker-compose.yml` memuat kredensial PostgreSQL bawaan non-produksi secara hardcoded.
- **Dampak**: Jika salinan database atau backup tidak terenkripsi terekspos, kredensial integrasi eksternal berisiko ikut terbuka.
- **Rekomendasi**:
  1. Sentralisasi kunci provider eksternal ke **LiteLLM Gateway** menggunakan Docker secrets / file environment berizin `0600` (atau SOPS/age), sehingga `core-api` cukup menyimpan alias model & referensi virtual key.
  2. Jika kredensial notifikasi tetap disimpan di DB, terapkan enkripsi AEAD di tingkat aplikasi (`AES-256-GCM` / `XChaCha20-Poly1305`) menggunakan `APP_MASTER_KEY` dari Docker secret.
  3. Hapus nilai kredensial hardcoded dari `docker-compose.yml`; wajibkan variabel lingkungan tanpa fallback default (`${POSTGRES_PASSWORD:?required}`).
- **Acceptance Criteria**:
  - Tidak ada kredensial hardcoded di `docker-compose.yml` maupun nilai kunci tidak terenkripsi di kolom database.
  - File `.env` / Docker secret di host memiliki kepemilikan terbatas dengan permission `0600`.

---

### INF-004 — Isolasi Eksekusi Worker, Filter Environment, dan Validasi Tujuan Jaringan Outbound Belum Memadai
- **Severity**: `P0`
- **Kategori**: Worker isolation, Secret management
- **Bukti Lokasi File**:
  - `backend/crates/worker/src/tools/workspace_run_command.rs:33-95`
  - `backend/TOOLS.md:5` ("The command process is not an operating system security sandbox")
  - `backend/crates/worker/src/tools/webhook_post.rs:29-47`
  - `backend/crates/worker/src/tools/mod.rs:78-93` (`http_get_summary`)
  - `backend/crates/worker/src/tools/render_short_video.rs:106-117` (`download`)
  - `backend/crates/worker/src/notifications.rs:65-74`
- **Permasalahan**:
  1. `workspace_run_command` menjalankan tool runtime (`npm`, `npx`, `node`, `python`, `cargo`, `ffmpeg`) langsung di namespace OS container `worker` tanpa isolasi sandbox (filesystem, proses, dan jaringan).
  2. Penyaringan environment proses anak (`workspace_run_command.rs:83-94`) menggunakan **denylist statis** sehingga variabel konfigurasi/integrasi di luar daftar tersebut masih dapat diwariskan ke subprocess.
  3. Klien HTTP outbound pada tool worker dan notifikasi baru memvalidasi skema `http`/`https`, belum menerapkan validasi blokir terhadap alamat jaringan non-publik (loopback, RFC1918, link-local, dan hostname internal Docker).
- **Dampak**: Tanpa hardening isolasi, proses anak maupun panggilan outbound berisiko melewati batas isolasi antar-tugas dan mengakses layanan internal di dalam Docker network. *(Rincian teknis kerentanan sensitif disampaikan privat kepada pemilik repositori.)*
- **Rekomendasi**:
  1. Ganti denylist env pada `workspace_run_command.rs` menjadi `process.env_clear()` dan hanya teruskan allowlist minimal (`PATH`, `HOME`, `TMPDIR`, `LANG`).
  2. Nonaktifkan `workspace_run_command` secara default di production (`ENABLE_UNSANDBOXED_EXEC=false`) hingga eksekusi dipindah ke runner terisolasi (container ephemeral per-job dengan `--network=none`, `--read-only`, `--cap-drop=ALL`, `--pids-limit=64`, `--memory=256m`, non-root UID, atau `nsjail`/`bubblewrap`).
  3. Terapkan validator alamat tujuan outbound setelah resolusi DNS untuk menolak rentang alamat non-publik/internal, kecuali allowlist eksplisit untuk integrasi internal terverifikasi (seperti endpoint webhook n8n).
- **Acceptance Criteria**:
  - Subprocess hanya menerima variabel environment pada daftar allowlist minimal (`PATH`, `HOME`, `TMPDIR`).
  - Permintaan outbound ke rentang alamat loopback, privat (RFC1918), dan link-local ditolak sebelum koneksi terbentuk, kecuali endpoint internal yang diizinkan eksplisit.
  - Container `worker` berjalan sebagai non-root user dengan `cap_drop: [ALL]` dan `no-new-privileges:true`.

---

### INF-005 — Port PostgreSQL `5432` Dipublikasikan ke Semua Antarmuka (`0.0.0.0`) & Nihil Isolasi Jaringan Docker
- **Severity**: `P0`
- **Kategori**: Port configuration, Current infrastructure architecture
- **Bukti Lokasi File**:
  - `docker-compose.yml:8-9` (`ports: - "5432:5432"`)
- **Permasalahan**: `docker-compose.yml` memetakan port PostgreSQL langsung ke semua interface host (`0.0.0.0:5432`) tanpa jaringan internal khusus. Di Ubuntu Server, Docker memanipulasi rantai `iptables` (`DOCKER` / `PREROUTING`) sebelum aturan `ufw` di rantai `INPUT`, sehingga port `5432` tetap dapat diakses dari luar meskipun aturan UFW standar aktif.
- **Dampak**: Layanan database terekspos ke jaringan publik alih-alih terbatas pada jaringan internal container.
- **Rekomendasi**:
  1. Hapus pemetaan `ports` pada layanan `postgres` di `docker-compose.prod.yml` (gunakan hanya `expose: ["5432"]` pada jaringan `data_net` dengan `internal: true`). Untuk dev lokal, batasi ke `"127.0.0.1:5432:5432"`.
  2. Hanya `caddy` yang memublikasikan port `80/tcp`, `443/tcp`, dan `443/udp` ke publik.
  3. Konfigurasikan aturan `DOCKER-USER` atau `ufw-docker` pada host Ubuntu.
- **Acceptance Criteria**:
  - Pemindaian port eksternal dari luar VPS hanya menemukan port `80`, `443`, dan port SSH terbatas; port `5432`, `3001`, `4000`, `5678`, dan `8080` tertutup dari publik.
  - `docker network inspect data_net` menampilkan `"Internal": true`.

---

### INF-006 — Ketiadaan Seluruh Artefak Containerisasi (`Dockerfile`, `.dockerignore`, Reverse Proxy, Stack Target)
- **Severity**: `P0`
- **Kategori**: Docker & containerization readiness, Current infrastructure architecture
- **Bukti Lokasi File**:
  - `docker-compose.yml:1-19` (hanya mendefinisikan `postgres`)
  - Root repositori (tidak ditemukan `Dockerfile*`, `.dockerignore`, `Caddyfile`, `docker-compose.prod.yml`)
  - `backend/crates/worker/Cargo.toml:15` (`tokio-cron-scheduler = { path = "../../vendor/tokio-cron-scheduler" }`)
- **Permasalahan**: Belum ada definisi build container untuk `core-api`, `worker`, dan `frontend`, belum ada konfigurasi `Caddy`, serta belum ada orkestrasi Compose untuk `LiteLLM`, `n8n`, `Hermes`, dan `pgvector`. Perlu dicatat bahwa `worker` bergantung pada crate lokal `backend/vendor/tokio-cron-scheduler`, sehingga `.dockerignore` dan konteks build `Dockerfile` backend wajib menyertakan `backend/vendor/`.
- **Dampak**: Aplikasi tidak dapat di-deploy secara deterministik ke Single VPS Ubuntu menggunakan Docker Compose sesuai target arsitektur.
- **Rekomendasi**:
  1. Buat multi-stage `Dockerfile.api` (runtime minimal Debian slim / distroless + `ca-certificates`, ~30–80 MB) dan `Dockerfile.worker` (runtime Ubuntu/Debian slim + `ffmpeg` >= 5.1, `ffprobe`, `fontconfig`, `fonts-dejavu-core`, `python3`, `edge-tts` di virtualenv, non-root user).
  2. Buat `Dockerfile.frontend` (build Vite dengan `VITE_API_BASE_URL=/api/v1`) yang menghasilkan static asset untuk dilayani langsung oleh `Caddy` (menghemat 1 container web server di VPS 8 GB).
  3. Pisahkan `docker-compose.yml` (dev lokal) dan `docker-compose.prod.yml` (full target stack + resource limits + log rotation + networks + healthchecks) beserta `Caddyfile` dan `.dockerignore`.
- **Acceptance Criteria**:
  - `docker compose -f docker-compose.prod.yml config` valid tanpa warning.
  - Seluruh image (`core-api`, `worker`, `frontend/caddy`) berhasil di-build secara reproducible dengan `--locked` / `npm ci` dan berjalan sebagai user non-root.

---

### INF-007 — Ketidakkompatibilitasan Linux Container pada `render_short_video`, `workspace_run_command`, dan Script OAuth
- **Severity**: `P1`
- **Kategori**: Linux compatibility
- **Bukti Lokasi File**:
  - `backend/crates/worker/src/tools/render_short_video.rs:319` (`run_process("python", &args, ...)`)
  - `backend/crates/worker/src/tools/render_short_video.rs:340` (`run_process("ffprobe", ...)`)
  - `backend/crates/worker/src/tools/render_short_video.rs:502-506` (`font_opt = ""` pada non-Windows)
  - `backend/crates/worker/src/tools/render_short_video.rs:549` (filter `lavfi` `gradients=...`)
  - `backend/crates/worker/src/tools/workspace_run_command.rs:33` (`["npm", "npx", "node", "python", "cargo", "ffmpeg"]`)
  - `scripts/get_youtube_token.py:13,82-86` (`REDIRECT_URI = "http://localhost:8765"`, `webbrowser.open`)
  - `backend/vendor/tokio-cron-scheduler/src/lib.rs:37,49` (evaluasi cron selalu UTC)
- **Permasalahan**:
  1. Kode memanggil executable `"python"`, padahal pada Ubuntu 24.04 / Debian 12 standar hanya tersedia `python3` (kecuali paket `python-is-python3` dipasang). Akibatnya `generate_edge_tts` diam-diam gagal (`_ => false`) dan video kehilangan narasi suara.
  2. Pada Linux, `font_opt` dikosongkan (`""`), sehingga FFmpeg `drawtext` bergantung penuh pada `fontconfig` dan font default sistem. Pada image container minimal tanpa `fontconfig` + `fonts-dejavu-core`, render FFmpeg akan gagal total.
  3. Filter `gradients` pada fallback backdrop (`render_short_video.rs:549`) memerlukan FFmpeg >= 5.1 (Ubuntu 24.04 menyediakan FFmpeg 6.1, namun Debian 11/image lama memiliki FFmpeg 4.x yang gagal).
  4. `scripts/get_youtube_token.py` membuka browser lokal (`webbrowser.open`) di `127.0.0.1:8765`, yang tidak bisa berjalan langsung pada Ubuntu VPS headless tanpa SSH port forwarding.
  5. Scheduler cron vendored selalu menggunakan `Utc::now()`, berpotensi membingungkan jadwal operasional WIB (UTC+7) bila tidak didokumentasikan.
- **Dampak**: Fitur rendering video, TTS Indonesia, dan eksekusi Python gagal di Linux VPS meskipun berjalan di mesin Windows pengembang.
- **Rekomendasi**:
  1. Di `Dockerfile.worker` (basis Ubuntu 24.04 / Debian 12+): pasang `ffmpeg`, `fontconfig`, `fonts-dejavu-core`, `python3`, `python3-venv`, `python-is-python3` (atau ubah kode untuk mendukung `python3`), serta instal `edge-tts` di venv terisolasi.
  2. Tambahkan `FONT_FILE` env var atau fallback font eksplisit `/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf` di Linux.
  3. Dokumentasikan prosedur SSH tunnel (`ssh -L 8765:127.0.0.1:8765`) atau ganti alur OAuth dengan mode copy-paste redirect URL untuk server headless.
- **Acceptance Criteria**:
  - Smoke test `render_short_video` di dalam container Linux menghasilkan `output.mp4` valid lengkap dengan subtitle ter-render dan track audio (bila jaringan Edge-TTS tersedia) tanpa error font/binary.

---

### INF-008 — Image PostgreSQL Belum Menyertakan `pgvector`, Tanpa Tuning, dan Tanpa Pemisahan DB Multi-Layanan
- **Severity**: `P1`
- **Kategori**: Database persistence, Kesiapan integrasi Hermes, Kesiapan integrasi n8n, Kesiapan integrasi LiteLLM
- **Bukti Lokasi File**:
  - `docker-compose.yml:3` (`image: postgres:16-alpine`)
  - `backend/crates/core-api/migrations/20261217000000_init.sql:1` (hanya `CREATE EXTENSION IF NOT EXISTS pgcrypto;`)
  - `backend/crates/shared/src/db.rs:4-6` (`PgPoolOptions::new().max_connections(10)`)
- **Permasalahan**: Target arsitektur mewajibkan `PostgreSQL + pgvector` yang juga akan menopang `core-api`, `worker`, `LiteLLM`, `n8n`, dan `Hermes`. Image `postgres:16-alpine` tidak membawa ekstensi `vector` (`pgvector`). Selain itu, belum ada skrip inisialisasi pemisahan database/user per layanan, dan konfigurasi default Postgres (`shared_buffers=128MB`, `max_connections=100`) belum dituning untuk VPS 8 GB RAM dengan indeks vektor HNSW.
- **Dampak**: `CREATE EXTENSION vector` akan gagal; jika seluruh layanan berbagi 1 database/user superuser `automation`, kompromi pada satu layanan (mis. n8n/Hermes) memberi akses penuh ke data/secret seluruh sistem dan konflik migrasi tabel.
- **Rekomendasi**:
  1. Ganti image menjadi `pgvector/pgvector:pg16` (berbasis Debian untuk kompatibilitas glibc/collation lebih stabil dibanding musl/Alpine saat upgrade).
  2. Buat init script `/docker-entrypoint-initdb.d/01-init-dbs.sql` yang memisahkan database & role least-privilege: `automation_db` (`app_user`), `litellm_db` (`litellm_user`), `n8n_db` (`n8n_user`), dan `hermes_db` (`hermes_user` dengan `CREATE EXTENSION vector`).
  3. Terapkan tuning PostgreSQL untuk VPS 8 GB RAM (alokasi container 1.5 GB): `shared_buffers=384MB`, `effective_cache_size=1GB`, `work_mem=8MB`, `maintenance_work_mem=128MB`, `max_connections=80`, `checkpoint_completion_target=0.9`.
  4. Buat `DB_MAX_CONNECTIONS` dapat dikonfigurasi via env var (default `8` untuk `core-api`, `5` untuk `worker`).
- **Acceptance Criteria**:
  - `SELECT extname, extversion FROM pg_extension WHERE extname='vector';` berhasil di `hermes_db` / `automation_db`.
  - Masing-masing layanan hanya memiliki hak akses ke database miliknya sendiri.

---

### INF-009 — Nihil Strategi Backup, Retensi Disk Artefak Video, dan Disaster Recovery
- **Severity**: `P0`
- **Kategori**: Backup & recovery, Database persistence, Disaster recovery
- **Bukti Lokasi File**:
  - `docker-compose.yml:10-11,17-18` (hanya volume lokal `postgres_data`)
  - `backend/crates/worker/src/tools/render_short_video.rs:393-394,474,592` (menulis `source_video.mp4`, `source_image.jpg`, `source_audio.mp3`, `caption_*.txt`, `output.mp4` secara permanen)
  - Seluruh repositori (nihil skrip backup/restore/cleanup)
- **Permasalahan**: Tidak ada mekanisme backup database otomatis, tidak ada sinkronisasi offsite, dan tidak ada mekanisme pembersihan (`TTL`) direktori `workspaces/<task_id>/`. Setiap tugas video menyimpan file mentah hingga 25 MB video + 25 MB audio + `output.mp4` (total 30–80 MB per tugas) tanpa pernah dihapus.
- **Dampak**: (1) Kegagalan disk VPS atau kesalahan migrasi mengakibatkan kehilangan data permanen (`RPO = tak terhingga`). (2) Pertumbuhan artefak media dan log container akan memenuhi disk VPS sehingga PostgreSQL berhenti menulis (*disk full crash*).
- **Rekomendasi**:
  1. Terapkan backup PostgreSQL otomatis harian (`pg_dumpall` atau `pg_dump -Fc` per DB) yang dienkripsi (`age`/`gpg` atau `restic`) dan diunggah ke object storage offsite (Cloudflare R2 / Backblaze B2 / S3) dengan retensi 7 harian, 4 mingguan, 3 bulanan.
  2. Backup juga volume kritis: `n8n_data` (termasuk `N8N_ENCRYPTION_KEY` di vault terpisah), `Caddyfile`/`docker-compose.prod.yml`, dan `workspaces/` aktif.
  3. Tambahkan cron/systemd job pembersihan artefak intermediat (`source_video.mp4`, `source_image.jpg`, `caption_*.txt`) setelah render selesai, serta TTL (mis. 14–30 hari) untuk artefak lama atau pindahkan ke S3/R2.
  4. Jadwalkan uji restore otomatis bulanan ke container PostgreSQL temporer.
- **Acceptance Criteria**:
  - Backup terenkripsi berjalan otomatis via systemd timer/container dan terverifikasi muncul di bucket offsite.
  - Uji restore dari backup ke instance PostgreSQL bersih berhasil dan lolos query verifikasi schema/row count dalam waktu < 60 menit (RTO).
  - Pemakaian disk oleh `workspaces/` dibatasi kebijakan retensi + alert saat disk VPS > 80%.

---

### INF-010 — Nihil Graceful Shutdown (`SIGTERM`), Startup DB Retry pada Worker, dan Healthcheck Worker
- **Severity**: `P1`
- **Kategori**: Health checks, Service dependencies, Docker & containerization readiness
- **Bukti Lokasi File**:
  - `backend/crates/core-api/src/main.rs:84-85,122` (`axum::serve(listener, ...).await?` tanpa `with_graceful_shutdown`)
  - `backend/crates/worker/src/main.rs:28,48-72` (`db::connect` langsung gagal tanpa retry; `loop` tanpa sinyal `SIGTERM` dan tanpa healthcheck)
  - `backend/crates/core-api/src/main.rs:126-129` (hanya `GET /api/v1/health`)
- **Permasalahan**:
  1. `core-api` dan `worker` tidak menangani sinyal `SIGTERM`/`SIGINT`. Saat `docker compose up -d` (redeploy/restart), Docker menunggu 10 detik lalu mengirim `SIGKILL`, memutus request aktif, render FFmpeg, atau upload YouTube di tengah jalan dan meninggalkan tugas berstatus `running` hingga stale 10 menit.
  2. `worker` tidak memiliki endpoint/file healthcheck sehingga Docker tidak dapat mendeteksi kondisi *hung* atau *deadlock*.
  3. `worker` langsung exit jika PostgreSQL belum siap 100% saat boot; dan `core-api` menjalankan `sqlx::migrate!` langsung di dalam proses web server (berisiko race condition bila suatu saat direplikasi >1).
- **Dampak**: Setiap deployment menyebabkan gangguan request, tugas terhenti tidak bersih, dan worker mati diam-diam tanpa auto-restart berbasis healthcheck.
- **Rekomendasi**:
  1. Tambahkan `with_graceful_shutdown` (listening `SIGINT`/`SIGTERM`) pada `core-api` dan `CancellationToken` + `stop_grace_period: 60s` pada `worker` agar tugas aktif diselesaikan/ditandai bersih sebelum keluar.
  2. Tambahkan mekanisme liveness pada `worker`: tulis timestamp ke `/tmp/worker.heartbeat` setiap iterasi loop (atau sediakan mini HTTP server internal `:9091/healthz`), lalu pasang `HEALTHCHECK` Docker memeriksa umur heartbeat < 30 detik.
  3. Gunakan `depends_on: postgres: { condition: service_healthy }` di Compose, serta pisahkan migrasi ke init-container/one-shot command saat deployment.
- **Acceptance Criteria**:
  - Mengirim `docker stop` pada `core-api` dan `worker` menghasilkan exit code `0` bersih tanpa `SIGKILL`.
  - `docker ps` menampilkan status `(healthy)` untuk seluruh layanan (`postgres`, `core-api`, `worker`, `caddy`, `litellm`, `n8n`, `hermes`).

---

### INF-011 — Lease Tugas 10 Menit Tanpa Heartbeat & Risiko Eksekusi Efek Samping Ganda
- **Severity**: `P1`
- **Kategori**: Worker isolation, Scalability & performance
- **Bukti Lokasi File**:
  - `backend/crates/worker/src/main.rs:77-82` (`status='running' AND updated_at < now() - interval '10 minutes'`)
  - `backend/crates/worker/src/main.rs:157-251` (`MAX_TOOL_CALLS = 8`; setiap LLM call timeout 90s di `llm.rs:305`, setiap command 60s, Fal.ai poll 120s, YouTube upload timeout 600s di `youtube_upload.rs:139`)
- **Permasalahan**: `claim_task` menganggap tugas `running` sebagai macet setelah `10 menit` sejak `updated_at`. Namun selama `execute_task` berjalan, `tasks.updated_at` **tidak pernah diperbarui**. Satu tugas dengan kombinasi pemanggilan LLM (90s), Fal.ai (120s), FFmpeg (60s), dan `youtube_upload` (timeout hingga 600s) secara matematis mudah melampaui 10 menit.
- **Dampak**: Jika dijalankan >1 worker (atau worker lain aktif saat restart), tugas yang masih berjalan akan diklaim ulang oleh worker kedua, memicu **biaya ganda** (LLM/Fal.ai), **upload video YouTube ganda**, atau **pengiriman webhook n8n ganda**.
- **Rekomendasi**:
  1. Tambahkan background heartbeat task di `worker` saat mengeksekusi tugas untuk memperbarui `tasks.updated_at = now()` (dan `lease_owner` / `lease_expires_at`) setiap 30–60 detik.
  2. Simpan `idempotency_key` pada efek samping eksternal (`webhook_post`, `youtube_upload`) dan pastikan batas konkurensi worker di MVP tetap 1 replika sampai lease heartbeat aktif.
- **Acceptance Criteria**:
  - Tugas yang berjalan selama >10 menit tetap memperbarui `updated_at` setiap <= 60 detik dan tidak pernah diklaim ulang oleh worker kedua.

---

### INF-012 — Konfigurasi Environment Tidak Lengkap & Bake-Time `VITE_API_BASE_URL` Rentan Salah Konfigurasi
- **Severity**: `P1`
- **Kategori**: Environment configuration, Docker & containerization readiness
- **Bukti Lokasi File**:
  - `.env.example:1-6` (hanya 5 variabel: `DATABASE_URL`, `PORT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`)
  - `backend/crates/worker/src/tools/render_short_video.rs:409,415,435` (`FAL_KEY`, `FAL_VIDEO_MODEL`, `PIXABAY_API_KEY`)
  - `backend/crates/worker/src/tools/youtube_upload.rs:20-22,52,57` (`YOUTUBE_REFRESH_TOKEN`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_ACCESS_TOKEN`, `YOUTUBE_API_KEY`)
  - `backend/crates/core-api/src/main.rs:76-77,80` (`dotenvy::from_path("../.env")`, `RUST_LOG`)
  - `frontend/src/lib/api.ts:23-26` (`VITE_API_BASE_URL || 'http://localhost:3001/api/v1'`, fallback `localStorage`)
  - `frontend/vite.config.ts:31-33` (Workbox PWA tanpa `navigateFallbackDenylist` untuk `/api/*`)
- **Permasalahan**:
  1. Terdapat 9+ environment variable aktif di kode backend/frontend yang tidak tercantum di `.env.example`, memicu misconfiguration saat provisioning VPS.
  2. `VITE_API_BASE_URL` dibakar saat build Vite dan default-nya `http://localhost:3001/api/v1`. Jika build produksi lupa menyetel `VITE_API_BASE_URL=/api/v1`, browser pengguna mencoba mengakses `localhost` perangkat mereka sendiri dan menyimpannya di `localStorage`.
  3. Konfigurasi `VitePWA` (`workbox`) tidak mengecualikan `/api/*` dari fallback navigasi SPA (`navigateFallbackDenylist: [/^\/api\//]`), berisiko mencegat tautan unduhan/pratinjau artefak di mode PWA terpasang.
- **Dampak**: Kegagalan koneksi API di perangkat mobile pengguna, artefak gagal dibuka di PWA, dan fitur video/YouTube gagal diam-diam di VPS.
- **Rekomendasi**:
  1. Lengkapi `.env.example` dengan seluruh variabel aplikasi + target stack (dikelompokkan per layanan, tanpa nilai rahasia) beserta komentar wajib/opsional.
  2. Pastikan build produksi frontend selalu menyetel `VITE_API_BASE_URL=/api/v1` (same-origin di balik Caddy) dan tambahkan `navigateFallbackDenylist: [/^\/api\//, /^\/n8n\//]` pada Workbox.
  3. Di Caddy, terapkan header `Cache-Control: no-cache` untuk `index.html` dan `sw.js`, serta `try_files {path} /index.html` untuk SPA route `/app`.
- **Acceptance Criteria**:
  - Seluruh env var yang dibaca kode terdokumentasi di `.env.example`.
  - Akses `https://<domain>/app` dan refresh langsung berhasil (HTTP 200), dan request API menuju same-origin `/api/v1/*` tanpa error mixed-content atau CORS.

---

### INF-013 — Observabilitas, Logging, dan Rotasi Log Container Belum Siap Production
- **Severity**: `P1`
- **Kategori**: Logging & monitoring
- **Bukti Lokasi File**:
  - `backend/crates/core-api/src/main.rs:78-83` (`tracing_subscriber::fmt()`, tanpa format JSON dan tanpa `TraceLayer`)
  - `backend/Cargo.toml:18` (`tower-http = { version = "0.6", features = ["cors", "trace"] }` — fitur `trace` aktif namun tidak dipakai di router)
  - `backend/crates/worker/src/main.rs:22-27`
  - `docker-compose.yml` (tidak ada konfigurasi `logging` driver & rotasi)
- **Permasalahan**:
  1. Tidak ada log rotasi Docker (`max-size`, `max-file`) -> log container tumbuh tanpa batas hingga menghabiskan disk VPS.
  2. Log `core-api` dan `worker` berbentuk teks polos tanpa `request_id`/`trace_id`, dan `TraceLayer` tidak dipasang sehingga request HTTP (latency, status 4xx/5xx, path) tidak tercatat di log API.
  3. Tidak ada endpoint metrik (`/metrics` Prometheus) untuk memantau kedalaman antrean `tasks` (`queued`, `running`, `failed`), latency LLM, penggunaan CPU/RAM container, maupun kapasitas disk.
- **Dampak**: Saat terjadi insiden di VPS (OOM, antrean macet, provider 503, atau lonjakan biaya), tim tidak memiliki visibilitas akar masalah maupun peringatan dini.
- **Rekomendasi**:
  1. Setel global Docker daemon log rotation (`/etc/docker/daemon.json`) dan per-service di Compose: `driver: json-file`, `max-size: "20m"`, `max-file: "5"`.
  2. Aktifkan JSON structured logging (`tracing_subscriber::fmt().json()`) + `TraceLayer` di `core-api` serta `request_id` correlation.
  3. Untuk VPS 8 GB RAM, gunakan stack monitoring ringan (~150–250 MB total): **Caddy access logs (JSON)** + **Uptime Kuma / Healthchecks.io** (eksternal) + **node_exporter / cAdvisor ringan atau Netdata/Beszel** + alert Telegram saat disk >80%, RAM >85%, container unhealthy, atau task `failed` berturut-turut.
- **Acceptance Criteria**:
  - Setiap container memiliki batas ukuran log maksimum 100 MB (5 x 20 MB).
  - Setiap request HTTP tercatat dalam format JSON dengan status code dan latency.
  - Simulasi container mati atau disk penuh memicu notifikasi alert dalam <= 2 menit.

---

### INF-014 — Kesiapan Integrasi Ekosistem Target (LiteLLM, n8n, Hermes) Masih Belum Terbangun
- **Severity**: `P1`
- **Kategori**: Kesiapan integrasi LiteLLM, Kesiapan integrasi n8n, Kesiapan integrasi Hermes
- **Bukti Lokasi File**:
  - `backend/crates/shared/src/llm.rs:105-130,309-318,432-438` (adapter `openai_compatible`, timeout 90s, kalkulasi biaya manual)
  - `backend/crates/worker/src/tools/webhook_post.rs:28-59` (POST tanpa auth header / HMAC)
  - `backend/crates/worker/src/notifications.rs:65-83` (POST tanpa auth header / HMAC)
  - `docker-compose.yml` (nihil definisi `litellm`, `n8n`, `hermes`)
- **Permasalahan**:
  1. **LiteLLM Gateway**: Secara protokol, `OpenAiCompatibleAdapter` (`shared/src/llm.rs:105-130`) sudah siap memanggil `http://litellm:4000/v1/chat/completions` dengan Bearer key. Namun belum ada service LiteLLM, `litellm_config.yaml`, virtual key per divisi, dan sinkronisasi biaya (kode menghitung biaya secara lokal di `llm.rs:432-438`, berisiko tidak cocok dengan biaya aktual LiteLLM).
  2. **n8n Community**: `webhook_post` dan `notify_webhook_url` tidak mendukung header otentikasi (`Authorization` / `X-Webhook-Secret` / HMAC signature). Selain itu, belum ada konfigurasi `N8N_ENCRYPTION_KEY`, `WEBHOOK_URL`, `EXECUTIONS_DATA_PRUNE=true`, maupun endpoint callback aman di `core-api` untuk n8n.
  3. **Hermes Agent**: 0% artefak di repo. Belum ada keputusan kontrak integrasi (apakah `worker` mendelegasikan tugas ke Hermes via HTTP/MCP/OpenAI-compatible endpoint, atau Hermes bertindak sebagai agen terpisah yang berbagi `LiteLLM` + `pgvector`), belum ada isolasi jaringan/resource, dan belum ada pembatasan tool/browser Hermes yang boros RAM.
- **Dampak**: Menambahkan ketiga layanan ke VPS 8 GB tanpa desain kontrak, autentikasi antar-layanan, dan kebijakan retensi/memori akan menyebabkan konflik port, kebocoran akses internal, duplikasi biaya, dan OOM.
- **Rekomendasi**:
  1. **LiteLLM**: Deploy sebagai single-worker (`--num_workers 1`) di `app_net` (`:4000`), simpan seluruh API key provider eksternal hanya di LiteLLM, aktifkan `litellm_db`, arahkan semua `llm_providers` di `core-api` ke `http://litellm:4000/v1` (`adapter_type = openai_compatible`).
  2. **n8n**: Deploy di `app_net` (`:5678`) dengan `n8n_db`, wajibkan `N8N_ENCRYPTION_KEY`, `EXECUTIONS_DATA_PRUNE=true`, `EXECUTIONS_DATA_MAX_AGE=168`, `N8N_DIAGNOSTICS_ENABLED=false`, proteksi UI via Caddy auth/VPN, dan tambahkan dukungan header secret/HMAC pada `webhook_post` & `notifications`.
  3. **Hermes**: Deploy di `app_net` dengan batas RAM ketat (`mem_limit: 1024m`), arahkan seluruh panggilan LLM Hermes melalui `LiteLLM` (`http://litellm:4000/v1`), berikan `hermes_db` dengan `pgvector`, dan komunikasikan dengan `worker` lewat tool adapter terautentikasi (Bearer internal token).
- **Acceptance Criteria**:
  - Semua panggilan LLM dari `core-api`, `worker`, `Hermes`, dan `n8n` melewati `LiteLLM` tanpa menyimpan key provider langsung di container lain.
  - Komunikasi `worker <-> n8n` dan `worker <-> Hermes` terautentikasi di jaringan internal `app_net`.

---

### INF-015 — Bottleneck Performa & Skalabilitas: Badai Polling N+1, Query Tanpa Paginasi, Cron 1 Hz, dan Streaming Video
- **Severity**: `P2`
- **Kategori**: Scalability & performance, Resource requirements
- **Bukti Lokasi File**:
  - `frontend/src/App.tsx:129-157,234-250` (poll setiap 4 detik + `Promise.all(eligible.map(getTaskArtifacts))`)
  - `backend/crates/core-api/src/main.rs:468-500` (`GET /divisions/:id/messages` mengambil seluruh `tasks` dan seluruh `task_logs` tanpa `LIMIT`)
  - `backend/crates/worker/src/main.rs:33,364-385` (cron `* * * * * *` melakukan query `SELECT * FROM agents` setiap 1 detik)
  - `backend/crates/worker/src/tools/youtube_upload.rs:131` (`tokio::fs::read(&path)` memuat penuh hingga 25 MB ke RAM)
  - `backend/crates/core-api/src/main.rs:680-716` (`download_artifact` tidak mendukung HTTP `Range` / `206 Partial Content`)
- **Permasalahan**:
  1. Setiap 4 detik, 1 tab browser memicu `2 + N` request HTTP (`messages` + `divisions` + `N` request `artifacts` untuk setiap tugas historis). Pada 50 tugas, 1 pengguna menghasilkan ~13 req/detik ke `core-api`, masing-masing menjalankan query PostgreSQL dan `fs::read_dir` di disk.
  2. `GET /divisions/:id/messages` tidak memiliki paginasi, sehingga ukuran payload JSON dan konsumsi memori membesar linear sepanjang waktu.
  3. `worker` mengeksekusi query jadwal cron setiap 1 detik (`* * * * * *`), bukan setiap 1 menit atau event-driven.
  4. `download_artifact` belum mendukung HTTP `Range` request; pemutaran `<video>` MP4 di Safari iOS PWA sering gagal/macet tanpa `Accept-Ranges: bytes`.
- **Dampak**: Saturasi `PgPool` (`max_connections=10`), beban CPU/I/O tidak perlu pada VPS 4 vCPU, serta kegagalan preview video di PWA iOS.
- **Rekomendasi**:
  1. Kembalikan metadata `artifacts` langsung dalam respons `messages` (atau ambil hanya untuk tugas yang terlihat/berubah) dan tambahkan paginasi (`limit=50&before=...`). Pertimbangkan SSE/WebSocket pada fase berikutnya.
  2. Ubah interval pengecekan cron dari setiap 1 detik menjadi setiap 15–60 detik (atau hanya jalankan saat detik `00` untuk ekspresi 5-field) dan cache daftar agen terjadwal.
  3. Tambahkan dukungan `Range` (`tower_http::services::ServeFile` atau header `Accept-Ranges`) untuk streaming MP4, dan gunakan streaming body (`ReaderStream`) pada `youtube_upload.rs` alih-alih `tokio::fs::read`.
- **Acceptance Criteria**:
  - Pada divisi dengan 100 tugas historis, 1 tab aktif mengirim <= 2 request per siklus poll (bukan 102 request).
  - Pemutaran video `output.mp4` melalui Caddy mendukung respons `206 Partial Content`.

---

### INF-016 — Pipeline CI/CD Belum Mencakup Build Image, Security Scanning, Uji Worker, dan Deployment Aman
- **Severity**: `P2`
- **Kategori**: CI/CD readiness
- **Bukti Lokasi File**:
  - `.github/workflows/ci.yml:1-71`
- **Permasalahan**: Workflow CI yang ada sudah baik untuk tahap awal (memverifikasi `npm ci && npm run build` pada Node 22 serta `cargo test/build --workspace --locked` dan healthcheck `core-api` terhadap `postgres:16-alpine`). Namun masih terdapat celah besar untuk production CD:
  1. Tidak ada build & publish Docker image (mis. ke GHCR) dengan tag commit SHA (immutable).
  2. Tidak ada security scanning (`cargo-audit`, `npm audit`, `Trivy` untuk image & Compose/IaC, secret scanning `gitleaks`).
  3. Tidak ada uji smoke startup untuk binary `worker` maupun pengujian dengan image `pgvector/pgvector:pg16`.
  4. Tidak ada pipeline CD ke VPS (SSH deploy berbasis artifact tag + migrasi pre-deploy + healthcheck gate + rollback otomatis bila gagal).
- **Dampak**: Deployment ke VPS harus dilakukan manual (`git pull` & kompilasi Rust di VPS 4 vCPU/8 GB RAM akan menghabiskan CPU/RAM produksi dan berisiko membuat layanan live OOM!).
- **Rekomendasi**:
  1. **Jangan pernah compile Rust/Vite di VPS produksi.** Bangun multi-stage Docker image di GitHub Actions dan push ke GHCR dengan tag `sha-<short_sha>` + `latest`.
  2. Tambahkan job `security` (`gitleaks`, `cargo-audit`, `trivy image`) dan ubah service DB CI ke `pgvector/pgvector:pg16`.
  3. Tambahkan workflow CD (manual approval / tag release `v*`) yang menarik image pre-built di VPS, menjalankan backup pre-deploy, menjalankan migrasi, memperbarui container, memverifikasi `/api/v1/health`, dan rollback otomatis ke tag sebelumnya jika healthcheck gagal.
- **Acceptance Criteria**:
  - Merge ke branch rilis menghasilkan image Docker terverifikasi (0 kerentanan Critical tak tertangani) di registry.
  - VPS produksi tidak memerlukan `cargo`, `rustc`, maupun `node` terpasang di host; deployment selesai dalam < 2 menit dengan rollback teruji.

---

### INF-017 — Ketergantungan Eksternal Rapuh & Single Point of Failure (SPOF) pada Single VPS
- **Severity**: `P2`
- **Kategori**: Single point of failure, Disaster recovery
- **Bukti Lokasi File**:
  - `backend/crates/worker/src/tools/web_search.rs:61-71` (HTML scraping `html.duckduckgo.com` & `lite.duckduckgo.com`)
  - `backend/crates/worker/src/tools/render_short_video.rs:308-328` (unofficial Microsoft `edge_tts`)
  - `backend/crates/shared/src/llm.rs:459-463` (hanya 1 fallback provider tanpa circuit breaker/backoff)
  - `docker-compose.yml` (semua komponen pada 1 host & 1 instance PostgreSQL)
- **Permasalahan**:
  1. **SPOF Infrastruktur**: Seluruh komponen (Caddy, Core API, Worker, PostgreSQL+pgvector, LiteLLM, n8n, Hermes, storage artefak) berada pada satu node VPS. Downtime host/kernel panic/maintenance provider membuat seluruh sistem mati.
  2. **Ketergantungan Layanan Non-Resmi**: `web_search` mengandalkan scraping HTML DuckDuckGo (rawan CAPTCHA/rate-limit dari IP datacenter VPS), dan `render_short_video` bergantung pada `edge_tts` (endpoint tidak resmi yang sering memblokir IP cloud VPS).
  3. **Ketiadaan Circuit Breaker**: Kegagalan berulang pada provider eksternal tidak memicu backoff/circuit breaker, memperlambat loop worker tunggal.
- **Dampak**: Layanan pencarian web dan voiceover video berisiko sering gagal di IP datacenter VPS; kegagalan VPS menghentikan seluruh operasional.
- **Rekomendasi**:
  1. Terima SPOF host sebagai trade-off sadar fase MVP Single VPS, namun mitigasi dampaknya dengan **RTO <= 60 menit** (IaC + backup offsite + image registry siap re-provision ke VPS baru).
  2. Sediakan provider resmi ber-API (mis. Tavily/Brave/SearXNG self-hosted untuk search; TTS API atau fallback lokal untuk voiceover) serta konfigurasi fallback & cooldown di **LiteLLM**.
  3. Siapkan jalur migrasi Fase 2: pisahkan **Managed PostgreSQL** dan **Object Storage (S3/R2)** dari VPS agar lapisan aplikasi menjadi stateless.
- **Acceptance Criteria**:
  - Daftar seluruh SPOF dan prosedur mitigasinya terdokumentasi di runbook operasional.
  - Kegagalan `web_search` atau `edge_tts` ditangani secara graceful dengan fallback terkonfigurasi tanpa membuat worker hang.

---

### INF-018 — Ketiadaan Resource Limits (`mem_limit`, `cpus`, `pids_limit`) & Manajemen Swap VPS
- **Severity**: `P1`
- **Kategori**: Resource requirements, Scalability & performance
- **Bukti Lokasi File**:
  - `docker-compose.yml:1-19` (tidak ada `mem_limit`, `cpus`, `pids_limit`, maupun `restart`)
- **Permasalahan**: Tanpa batas cgroup Docker dan kebijakan `restart: unless-stopped`, satu lonjakan memori dari `ffmpeg`, `n8n`, `Hermes`, atau `LiteLLM` di VPS 8 GB RAM akan memicu Linux OOM killer untuk membunuh proses bermemori terbesar — biasanya **PostgreSQL** — yang merusak seluruh layanan sekaligus.
- **Dampak**: Crash massal layanan (*cascading failure*) dan potensi korupsi transaksi atau restart loop tanpa kendali.
- **Rekomendasi**:
  1. Tetapkan `restart: unless-stopped`, `mem_limit`, `mem_reservation`, `cpus`, dan `pids_limit` untuk setiap service di `docker-compose.prod.yml`.
  2. Aktifkan **4 GB swapfile** (atau `zram` 2 GB + swapfile 2 GB) di Ubuntu VPS dengan `vm.swappiness=10` sebagai bantalan anti-OOM saat burst FFmpeg/n8n.
  3. Batasi thread FFmpeg (`-threads 2`) pada `render_short_video.rs` agar 2 vCPU tetap tersedia untuk `core-api`, `postgres`, dan `caddy`.
- **Acceptance Criteria**:
  - Setiap service di `docker-compose.prod.yml` memiliki batas eksplisit `mem_limit`, `cpus`, `pids_limit`, dan `restart: unless-stopped`.
  - Lonjakan memori di `worker`/`n8n`/`hermes` hanya me-restart container bersangkutan tanpa membunuh `postgres`.

---

## 5. Rekomendasi Spesifikasi VPS, Port Matrix & Estimasi Resource

### 5.1 Estimasi Resource per Layanan (Target Awal: 4 vCPU / 8 GB RAM)

> Catatan: Angka di bawah merupakan **estimasi arsitektur** berdasarkan profil runtime standar Linux x86_64 dan beban kode saat ini (bukan hasil benchmark live).

| Layanan / Komponen | RAM Baseline (Idle) | RAM Peak (Aktif) | Rekomendasi `mem_limit` (VPS 8 GB) | Rekomendasi `cpus` | Catatan Tuning Kritis |
| --- | --- | --- | --- | --- | --- |
| **OS Ubuntu 24.04 + Docker + Systemd** | 450 MB | 650 MB | *(Host)* | *(Shared)* | Aktifkan 4 GB swapfile (`swappiness=10`), unattended-upgrades (tanpa auto-reboot jam kerja). |
| **Caddy Reverse Proxy + Static PWA** | 50 MB | 120 MB | `256 MB` | `0.5` | Melayani bundle static React PWA langsung + TLS otomatis + rate limit. |
| **Rust `core-api`** | 25 MB | 80 MB | `256 MB` | `0.5` | Binary release static/slim; `DB_MAX_CONNECTIONS=8`. |
| **Rust `worker` (+ FFmpeg/TTS)** | 40 MB | 900 MB | `1,024 MB` | `1.5` | Konkurensi 1 tugas/worker; FFmpeg `-threads 2`; offload generasi video ke Cloud (Fal.ai). |
| **PostgreSQL 16 + `pgvector`** | 500 MB | 1,400 MB | `1,536 MB` | `1.5` | `shared_buffers=384MB`, `max_connections=80`, 4 DB terpisah (`app`, `litellm`, `n8n`, `hermes`). |
| **LiteLLM Gateway** | 350 MB | 750 MB | `1,024 MB` | `0.75` | Jalankan `--num_workers 1` (hindari multi-worker default yang boros RAM). |
| **n8n Community** | 350 MB | 850 MB | `1,024 MB` | `0.75` | `EXECUTIONS_DATA_PRUNE=true`, `NODE_OPTIONS=--max-old-space-size=768`. |
| **Hermes Agent** | 400 MB | 1,100 MB | `1,280 MB` | `1.0` | **Tanpa** headless Chromium/Playwright di VPS 8 GB; arahkan LLM ke LiteLLM. |
| **Monitoring & Backup Agent Ringan** | 120 MB | 250 MB | `384 MB` | `0.25` | Mis. Beszel/node_exporter + backup job periodik (tidak aktif 24/7). |
| **TOTAL** | **~2.29 GB** | **~6.10 GB** | **Sum Caps: ~6.78 GB** | *(Oversubscribed wajar)* | **Headroom di 8 GB RAM sangat ketat (~1.2–1.9 GB saat peak).** |

### 5.2 Rekomendasi Tier Spesifikasi VPS

| Tier | Spesifikasi | Kelayakan untuk Target Architecture | Kapan Digunakan |
| --- | --- | --- | --- |
| **Tier 1 — MVP Terkendali (Target Awal)** | **4 vCPU, 8 GB RAM, 80–100 GB NVMe SSD**, Ubuntu 24.04 LTS + **4 GB Swap** | **Layak dengan syarat ketat**: tanpa browser headless di Hermes, LiteLLM 1 worker, worker konkurensi 1, FFmpeg `-threads 2`, cloud video generation aktif, pruning n8n/artefak aktif, dan **build Docker dilakukan di GitHub Actions (bukan di VPS)**. | Fase awal Sprint 2–3, pengguna internal/tim kecil (<10 user aktif, beban serial). |
| **Tier 2 — Production Recommended (Disarankan)** | **4–8 vCPU, 16 GB RAM, 160 GB NVMe SSD**, Ubuntu 24.04 LTS + **4 GB Swap** | **Sangat layak & nyaman**: cukup headroom untuk `pgvector` HNSW index besar, Hermes dengan tool berat, n8n multi-workflow paralel, LiteLLM 2 worker, serta observabilitas lebih lengkap. | Begitu Hermes + n8n + pgvector aktif penuh di production harian. |
| **Tier 3 — Scale-Out / HA (Fase Lanjut)** | **App VPS (4 vCPU / 8 GB)** + **Managed PostgreSQL (pgvector)** + **S3/R2 Object Storage** | Menghilangkan SPOF data & storage; memungkinkan horizontal scaling `core-api` & `worker` tanpa shared filesystem lokal. | Saat SLA downtime ketat atau volume tugas video/agen meningkat signifikan. |

> **Estimasi Disk (80–100 GB NVMe di Tier 1)**:
> - OS + Docker images (`postgres+pgvector`, `litellm`, `n8n`, `hermes`, `worker+ffmpeg`, `core-api`, `caddy`): ~15–20 GB
> - PostgreSQL + `pgvector` + WAL: ~10–25 GB
> - Workspace artefak (dengan TTL 14–30 hari): ~15–25 GB
> - Docker logs (dibatasi rotasi 5x20MB x 8 container): < 1 GB
> - Swapfile (4 GB) + Buffer bebas wajib (>= 20%): ~20–25 GB

### 5.3 Port & Network Matrix (Production)

| Layanan | Port | Eksposur Publik | Jaringan Docker | Keterangan |
| --- | --- | --- | --- | --- |
| **Caddy** | `80/tcp`, `443/tcp`, `443/udp` | **YA (Satu-satunya)** | `edge_net`, `app_net` | Auto-HTTPS (Let's Encrypt), reverse proxy `/api/v1/*`, static PWA `/`, proteksi `/n8n/*`. |
| **SSH Host** | `22/tcp` (atau port kustom) | Terbatas (IP Allowlist / Tailscale) | Host OS | Key-only (`PasswordAuthentication no`), Fail2Ban. |
| **Rust `core-api`** | `3001/tcp` | **TIDAK** | `app_net`, `data_net` | Diakses hanya melalui Caddy (`http://core-api:3001`). |
| **Rust `worker`** | `9091/tcp` *(usulan health)* | **TIDAK** | `app_net`, `data_net` | Tanpa port publik; hanya outbound + internal healthcheck. |
| **PostgreSQL + pgvector** | `5432/tcp` | **TIDAK** | `data_net` (`internal: true`) | Tidak dipetakan ke host `0.0.0.0`. |
| **LiteLLM Gateway** | `4000/tcp` | **TIDAK** | `app_net`, `data_net` | Gateway AI terpusat untuk `core-api`, `worker`, `Hermes`, `n8n`. |
| **n8n Community** | `5678/tcp` | **TIDAK langsung** (via Caddy + Auth / Webhook spesifik) | `app_net`, `data_net` | Pisahkan path webhook publik (terverifikasi HMAC) dari UI editor (wajib VPN/SSO). |
| **Hermes Agent** | `8080/tcp` *(internal)* | **TIDAK** | `app_net`, `data_net` | Hanya dapat dipanggil dari `worker`/`core-api` dengan token internal. |

### 5.4 Evaluasi Kesiapan Integrasi Hermes Agent, n8n, dan LiteLLM pada Single VPS

| Komponen Target | Kesiapan Saat Ini di Repo | Bukti Kode | Persyaratan Infrastruktur & Kontrak Integrasi | Risiko Utama pada Single VPS (4 vCPU / 8 GB) |
| --- | --- | --- | --- | --- |
| **LiteLLM Gateway** | **Siap secara protokol (Kuning)** | `backend/crates/shared/src/llm.rs:105-130,309-318` (`openai_compatible` -> `POST /chat/completions` + Bearer auth) | Tambah service `litellm` (`:4000`, `app_net` + `data_net`), `litellm_db`, `litellm_config.yaml`, `LITELLM_MASTER_KEY` + `LITELLM_SALT_KEY`, dan pindahkan semua API key provider ke LiteLLM. | Multi-worker uvicorn default cepat memakan >1 GB RAM; wajib `--num_workers 1` dan sinkronisasi biaya (`x-litellm-response-cost`) dengan FinOps `core-api`. |
| **n8n Community** | **Parsial webhook outbound (Oranye)** | `backend/crates/worker/src/tools/webhook_post.rs`, `backend/crates/worker/src/notifications.rs:65-83`, `frontend/src/components/NotificationsModal.tsx:160-166` | Tambah service `n8n` (`:5678`, `app_net` + `data_net`), `n8n_db`, `N8N_ENCRYPTION_KEY`, `WEBHOOK_URL`, auth HMAC/Bearer pada outbound `webhook_post`/`notify_webhook_url`, dan proteksi UI n8n di Caddy. | Tanpa `EXECUTIONS_DATA_PRUNE=true`, histori eksekusi & payload biner membludakkan PostgreSQL dan memicu OOM Node.js (`NODE_OPTIONS=--max-old-space-size=768`). |
| **Hermes Agent** | **Belum ada / 0% (Merah)** | Nihil referensi di kode maupun Compose | Tambah service `hermes` (`app_net` + `data_net`), `hermes_db` dengan ekstensi `pgvector`, arahkan seluruh panggilan LLM ke `http://litellm:4000/v1`, buat kontrak HTTP/MCP terautentikasi dari `worker`, serta terapkan `mem_limit` ketat. | Runtime Python + indeks `pgvector` + tool berat (terutama headless browser/Playwright jika diaktifkan) sangat mudah memicu OOM di 8 GB RAM; wajib nonaktifkan browser lokal atau naik ke Tier 2 (16 GB RAM). |

### 5.5 Ringkasan Checklist Hardening Keamanan Single VPS Ubuntu
1. **Host OS & Firewall**: Ubuntu 24.04 LTS minimal, SSH key-only + Fail2Ban, UFW default deny inbound (hanya `80/tcp`, `443/tcp`, `443/udp`, SSH terbatas), serta aturan `DOCKER-USER` agar port container tidak menembus UFW (`INF-005`).
2. **Docker Daemon & Container**: User non-root pada seluruh image custom, `no-new-privileges:true`, `cap_drop: [ALL]`, `read_only: true` (kecuali mount `/tmp` & volume data), `pids_limit`, `mem_limit`, dan rotasi log `json-file` (`INF-004`, `INF-013`, `INF-018`).
3. **Edge & Aplikasi**: TLS otomatis + security headers (`HSTS`, `X-Content-Type-Options`, `X-Frame-Options`) di Caddy, wajib autentikasi API + CORS domain spesifik di `core-api` (`INF-002`), blokir SSRF pada seluruh HTTP client worker, dan `env_clear()` pada eksekusi proses anak (`INF-004`).
4. **Secret & Data**: Nol secret plaintext di Git/`docker-compose.yml`/kolom PostgreSQL (`INF-003`), pemisahan role & DB PostgreSQL per layanan (`INF-008`), serta backup terenkripsi offsite (`INF-009`).

---

## 6. Strategi Backup, SPOF, dan Disaster Recovery

### 6.1 Target RPO & RTO (Single VPS MVP)
- **RPO (Recovery Point Objective)**:
  - Database (`PostgreSQL + pgvector`): **<= 24 jam** (Fase 1: `pg_dump` harian terenkripsi ke S3/R2) -> **<= 15 menit** (Fase 2: WAL archiving dengan `WAL-G` atau `pgBackRest`).
  - Artefak Workspace: **<= 24 jam** (sinkronisasi incremental `restic`/`rclone` untuk artefak berstatus `approved`), atau **0 detik** jika bermigrasi langsung ke S3/R2.
  - Konfigurasi & Infra-as-Code (`docker-compose.prod.yml`, `Caddyfile`, `litellm_config.yaml`): **0 detik** (tersimpan di Git; secret terenkripsi terpisah di password manager / SOPS).
- **RTO (Recovery Time Objective)**: **<= 60 menit** pada skenario kegagalan total VPS (provisioning VPS baru -> instal Docker -> pull image dari GHCR -> restore secret & backup DB -> verifikasi `/api/v1/health` & smoke test).

### 6.2 Ringkasan Runbook Pemulihan Bencana (DR)
1. **Provisioning**: Buat VPS Ubuntu 24.04 baru (4 vCPU / 8 GB+), konfigurasi UFW + `DOCKER-USER`, 4 GB swap, dan Docker Engine.
2. **Pull Konfigurasi & Secret**: Clone repo konfigurasi infrastruktur, pulihkan file secret terenkripsi (termasuk `POSTGRES_PASSWORD`, `N8N_ENCRYPTION_KEY`, `LITELLM_MASTER_KEY`, `APP_MASTER_KEY`).
3. **Restore Data**: Nyalakan hanya container `postgres`, jalankan `pg_restore` dari snapshot offsite terbaru untuk `automation_db`, `litellm_db`, `n8n_db`, dan `hermes_db`; pulihkan volume `workspaces` & `n8n_data`.
4. **Start Stack & Verifikasi**: Jalankan `docker compose -f docker-compose.prod.yml up -d`, tunggu seluruh `HEALTHCHECK` berstatus `healthy`, arahkan ulang DNS A/AAAA record ke IP VPS baru, dan verifikasi TLS Caddy + alur 1 tugas uji.

---

## 7. Prioritas Tindak Lanjut & Rekomendasi Perubahan Terkecil

### 7.1 Roadmap Implementasi Infrastruktur
1. **Sprint 2 — Blocker Production (P0)**:
   - Implementasi `WORKSPACES_DIR` (`INF-001`), autentikasi API + pembatasan CORS (`INF-002`), enkripsi/pemindahan secret ke LiteLLM & env non-hardcoded (`INF-003`), isolasi `env_clear()` + blokir SSRF + nonaktifkan exec unsandboxed (`INF-004`), tutup port `5432` publik (`INF-005`), buat `Dockerfile.*` + `docker-compose.prod.yml` + `Caddyfile` (`INF-006`), dan aktifkan backup offsite otomatis (`INF-009`).
2. **Sprint 3 — Hardening Linux, Target Stack & Observabilitas (P1)**:
   - Perbaikan kompatibilitas Linux (`python3`, `fontconfig`, FFmpeg) (`INF-007`), migrasi ke `pgvector/pgvector:pg16` + pemisahan 4 DB (`INF-008`), graceful shutdown + worker healthcheck (`INF-010`), worker lease heartbeat (`INF-011`), penyelarasan env & PWA Workbox (`INF-012`), JSON logging + log rotation + monitoring ringan (`INF-013`), integrasi penuh `LiteLLM`, `n8n`, `Hermes` (`INF-014`), dan batas cgroup + swap (`INF-018`).
3. **Sprint 4 — Optimasi & CI/CD Otomatis (P2)**:
   - Eliminasi polling N+1 + paginasi + HTTP Range video (`INF-015`), pipeline build/scan GHCR + CD otomatis dengan rollback (`INF-016`), dan mitigasi SPOF eksternal (`INF-017`).

### 7.2 Satu Rekomendasi Perubahan Terkecil Berdampak Tertinggi untuk Sprint Berikutnya
**Tambahkan dukungan env var `WORKSPACES_DIR` di `backend/crates/shared/src/workspace.rs` bersamaan dengan `docker-compose.prod.yml` dasar (`pgvector/pgvector:pg16` internal-only tanpa port publik + `Dockerfile.api` + `Dockerfile.worker` + `Caddyfile` dengan auth gate).** Perubahan ini secara langsung membuka jalur containerisasi lintas-layanan di Ubuntu Linux, menutup eksposur publik PostgreSQL/API tanpa autentikasi, dan menjadi fondasi bersih sebelum memasang `LiteLLM`, `n8n`, dan `Hermes`.

---

## 8. Verifikasi Akhir Status Repositori

| Pemeriksaan | Hasil |
| --- | --- |
| Base Branch & Base Commit SHA | `setup/ai-sprint-1` (`d90b7bf1ecbba299f027600d3d8477e45d694a82`) |
| Target Branch Laporan | `sprint1/infrastructure` |
| File yang Di-commit | Hanya `docs/audit/infrastructure/SUMMARY.md` |
| Source code aplikasi diubah | Tidak ada |
| Merge ke `main` / Force push / Deploy / Akses secret | Tidak dilakukan |

