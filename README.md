# AI Command Center (Group Chat Edition)

Pusat kendali agen AI berbasis **Group Chat PWA** dengan backend Rust (Axum + SQLx + Tokio Worker) dan PostgreSQL. Mendukung multi-divisi, multi-provider LLM dengan auto-fallback, pelacakan biaya token (FinOps), penjadwalan cron, agent chaining, serta berbagai action tools untuk worker.

## Struktur Proyek

```text
.
├── backend/                  # Rust Cargo Workspace
│   ├── crates/shared/        # DB pool, model, multi-provider LLM engine, tools & workspace
│   ├── crates/core-api/      # Axum REST API + CORS + SQLx auto-migrations
│   ├── crates/worker/        # Background worker (queue polling, cron, chaining, tools, notifikasi)
│   └── TOOLS.md              # Dokumentasi action tools worker
├── frontend/                 # React + Vite + TypeScript + Tailwind + PWA
├── scripts/
│   └── get_youtube_token.py  # Helper OAuth satu kali untuk YOUTUBE_REFRESH_TOKEN
├── docker-compose.yml        # PostgreSQL 16 + core-api + worker + frontend
├── .env.example              # Template environment variable
└── prd.md                    # Spesifikasi produk & kontrak API
```

## Prasyarat

- **Rust & Cargo** (untuk menjalankan backend secara lokal)
- **Node.js & npm** (untuk frontend)
- **PostgreSQL 16** (lokal atau via Docker)
- **FFmpeg** di `PATH` (opsional, dibutuhkan oleh tool `render_short_video`)
- **Docker & Docker Compose** (opsional, untuk deployment penuh)

## Konfigurasi Environment (`.env`)

Salin template env dan isi sesuai kebutuhan:

```bash
cp .env.example .env
```

Variabel utama:
- `DATABASE_URL` — koneksi PostgreSQL (default: `postgres://automation:automation@localhost:5432/automation`).
- `PORT` — port `core-api` (default: `3001`).
- `API_TOKEN` — token acak minimal 32 karakter untuk membuat Admin pertama di /app. Setelah itu masuk dengan email dan kata sandi. Sesi berlaku 12 jam. Menu akun di header menyediakan Keluar dan manajemen pengguna bagi Admin.
- `SECRET_ENCRYPTION_KEY` — 64 karakter hex (32 byte) untuk mengenkripsi API key provider di database. Gunakan nilai yang sama untuk `core-api` dan `worker`; simpan cadangannya dengan aman karena data terenkripsi tidak dapat dibaca jika kunci hilang. Saat API pertama kali dimulai, API key lama yang belum terenkripsi akan dipindahkan otomatis.
- `FRONTEND_ORIGIN` — origin frontend yang diizinkan mengakses API (default: `http://localhost:5173`).
- `ENABLE_WORKSPACE_COMMANDS` — default `false`. Aktifkan hanya bila worker dijalankan di lingkungan terisolasi dan Anda mempercayai pengguna serta instruksi agennya.
- `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` — API key LLM sesuai `api_key_env_var` di tabel `llm_providers`.
- `FAL_KEY`, `FAL_VIDEO_MODEL`, `PIXABAY_API_KEY` — opsional untuk pembuatan/pencarian video di `render_short_video`.
- `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN` (atau `YOUTUBE_ACCESS_TOKEN`) — opsional untuk `youtube_upload`.
- `VITE_API_BASE_URL` — URL API untuk frontend (default: `http://localhost:3001/api/v1`).

> Notifikasi (misalnya webhook) juga dapat dikonfigurasi langsung melalui UI / endpoint `/api/v1/settings`.

Di PowerShell, buat nilai acak untuk dua rahasia baru dengan:

```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
[Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
```

Salin hasil pertama ke `API_TOKEN` dan hasil kedua ke `SECRET_ENCRYPTION_KEY` di `.env`. Jangan commit `.env`.

## Menjalankan Secara Lokal (Development)

### 1. Database PostgreSQL
Pastikan PostgreSQL berjalan, atau jalankan lewat Docker:

```bash
docker compose up -d postgres
```

### 2. Backend (`core-api` & `worker`)
Jalankan di dua terminal terpisah dari folder `backend/`:

```bash
# Terminal 1 — REST API (otomatis menjalankan SQLx migrations)
cd backend
cargo run --bin core-api

# Terminal 2 — Background Worker (queue polling, cron, chaining, tools)
cd backend
cargo run --bin worker
```

Ambil token sesi dari respons POST /api/v1/auth/login dengan JSON email dan password. Admin mengelola konfigurasi dan pengguna. Member dapat mengirim dan meninjau tugas. Viewer dapat membaca data semua divisi. Perubahan akun mencabut seluruh sesinya.

API aktif di `http://localhost:3001/api/v1`. Cek kesehatan:
```bash
curl -H "Authorization: Bearer <TOKEN_SESI>" http://localhost:3001/api/v1/health
```

### 3. Frontend (PWA)
```bash
cd frontend
npm install
npm run dev
```

Frontend aktif di `http://localhost:5173`.

## Menjalankan dengan Docker Compose (Full Stack)

Untuk membangun dan menjalankan seluruh stack (`postgres`, `core-api`, `worker`, `frontend`):

```bash
docker compose up --build -d
```

- Frontend: `http://localhost:5173`
- Core API: `http://localhost:3001/api/v1/health`
- PostgreSQL: `localhost:5432`

> Catatan: container `worker` sudah menyertakan `ffmpeg` sehingga tool `render_short_video` siap dipakai.

## Kontrol divisi

Di mode server, Admin dapat membuka **Kontrol divisi** dari menu utama.

- **Alur kerja** menampilkan rantai mulai dari agen yang dipilih. Simpan satu sambungan per perubahan. Pilih Selesai untuk memutus sambungan. Persetujuan memakai sambungan yang berlaku saat itu. Hanya agen aktif dalam satu divisi yang bisa disambungkan. Siklus ditolak.
- **Anggaran** mengatur batas estimasi biaya LLM dalam USD per bulan kalender menurut zona waktu PostgreSQL. Nol berarti tanpa batas. Harga provider dan jumlah token menentukan estimasi. Panggilan yang sudah berjalan dapat melewati batas. Pengujian provider dan biaya alat eksternal tidak termasuk. Saat anggaran habis, perintah dan revisi baru ditolak, antrean menunggu, jadwal dilewati, dan tugas yang membutuhkan panggilan tambahan dapat gagal.
- **Aktivitas** menampilkan 50 kejadian per halaman untuk seluruh divisi, mulai dari migrasi fitur. Riwayat mencakup login berhasil, metode dan jalur permintaan perubahan beserta status HTTP, serta perubahan status tugas. Badan permintaan dan token tidak dicatat.

### Memori & AI

Di **Kontrol divisi → Memori & AI**, pilih agen. Perubahan sakelar langsung disimpan. Memori dan supervisor awalnya nonaktif.

- **Memori agen** menyertakan cuplikan instruksi dan hasil dari lima tugas terakhir yang disetujui milik agen tersebut. Lupakan hasil lama menetapkan batas waktu baru tanpa menghapus chat. Menonaktifkan memori saja tidak mengatur ulang batas waktu.
- **Pustaka dokumen** menerima teks, TXT atau Markdown hingga 50.000 karakter per dokumen. Semua agen divisi dapat menggunakan hingga empat potongan teks yang cocok berdasarkan kata kunci. Kutipan dan memori dikirim ke provider yang memproses tugas. Menghapus dokumen tidak menghapus kutipan yang sudah masuk ke chat.
- **Supervisor** memerlukan setidaknya satu pelaksana aktif di divisi yang sama dan tidak boleh memiliki sambungan keluar tetap. Kirim tugas langsung atau jadwalkan tugas. Rencana berisi satu hingga lima instruksi untuk agen berbeda. Setujui untuk mengantrekan semuanya, revisi untuk menyusun ulang, atau tolak untuk membatalkan. Setiap hasil anak ditinjau terpisah. Tugas anak tidak mendelegasikan ulang melalui supervisor.
- **Coba ulang** berlaku untuk gangguan koneksi, timeout, respons terputus, atau HTTP 408, 429, 500, 502, 503 dan 504 setelah mekanisme fallback. Worker mengulang langkah LLM yang gagal maksimal dua kali (3 dan 10 detik), tanpa memulai ulang tugas atau mengulang langkah alat sebelumnya. Jeda tercatat di log tugas.

## Setup YouTube OAuth (Opsional)

Untuk mengaktifkan tool `youtube_upload`:

1. Isi `YOUTUBE_CLIENT_ID` dan `YOUTUBE_CLIENT_SECRET` di `.env` (dengan redirect URI `http://localhost:8765`).
2. Jalankan helper:
   ```bash
   python scripts/get_youtube_token.py
   ```
3. Login Google di browser — `YOUTUBE_REFRESH_TOKEN` akan otomatis disimpan ke `.env`.
4. Restart `worker` agar token baru terbaca.

## Daftar Endpoint Utama (`/api/v1`)

- `GET /health`
- `GET|POST /providers`, `PATCH|DELETE /providers/:id`
- `POST /test-llm`
- `GET /tools`
- `GET|PUT /settings`
- `GET|POST /divisions`
- `GET|POST /agents`, `PATCH /agents/:id`
- `GET /divisions/:id/messages`, `POST /divisions/:id/commands`
- `POST /tasks/:id/action` (`approve` | `revise` | `reject`)
- `GET /tasks/:task_id/artifacts`, `GET /tasks/:task_id/artifacts/:filename`
- `GET /usage/summary`

Detail spesifikasi & action tools dapat dilihat di [prd.md](prd.md) dan [backend/TOOLS.md](backend/TOOLS.md).
