# Panduan Troubleshooting & Diagnosis Kegagalan

Dokumen ini memuat langkah diagnosis sistematis untuk kendala umum pada container, PostgreSQL, `core-api`, `worker`, `frontend`, dan shared workspace.

---

## 1. Pemeriksaan Cepat Status Kesehatan Stack

Mulai diagnosis dengan tiga perintah berikut:

```bash
# 1. Status container, healthcheck, dan port binding
docker compose ps

# 2. Log terbaru seluruh layanan (tanpa mencetak isi .env)
docker compose logs --tail=100 --timestamps

# 3. Detail status healthcheck container bermasalah
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q core-api)" | jq
```

---

## 2. Diagnosis per Komponen

### A. PostgreSQL Gagal `healthy` atau Port Bentrok

**Gejala:** `bind: address already in use` pada `127.0.0.1:5432`, atau `postgres` terus restart.

**Diagnosis & Penanganan:**
1. Cek apakah ada layanan PostgreSQL lain yang memakai port `5432`:
   ```bash
   ss -tulpn | grep 5432 || true
   ```
2. Jika bentrok di lokal, jalankan dengan override port loopback:
   ```bash
   POSTGRES_PORT=5433 docker compose up -d --wait
   ```
3. Jika volume `postgres_data` dibuat dengan `POSTGRES_USER`/`POSTGRES_PASSWORD` lama, pastikan nilai env di `.env` cocok dengan kredensial saat volume pertama kali diinisialisasi. **Jangan menghapus `postgres_data`** untuk sekadar mengganti password — gunakan `ALTER USER` melalui `psql`.

### B. `core-api` Unhealthy, Gagal Koneksi Database, atau Konfigurasi Tidak Lengkap

**Gejala:** `core-api` exit saat startup atau healthcheck `GET /api/v1/auth/setup` gagal.

**Diagnosis:**
```bash
docker compose logs --tail=100 core-api
docker compose exec -T core-api curl -v http://127.0.0.1:3001/api/v1/auth/setup
```

> **Catatan:** Endpoint `GET /api/v1/health` dilindungi autentikasi Bearer dan **wajar mengembalikan `401 Unauthorized`** untuk klien anonim.

**Penyebab Umum:**
- `API_TOKEN` kosong, `< 32` karakter, atau masih memakai prefix `replace-with-` saat tabel `app_users` masih kosong → `core-api` sengaja fail-fast saat `auth::validate_setup`.
- `SECRET_ENCRYPTION_KEY` bukan tepat 64 karakter heksadesimal (atau tidak cocok dengan kunci yang mengenkripsi baris `enc:v1:` di DB) → `core-api` sengaja fail-fast saat `secrets::encrypt_existing_keys`.
- Migrasi SQLx gagal karena skema tidak cocok → cek pesan error `sqlx::migrate!` di log `core-api`.
- Kredensial `DATABASE_URL` tidak sesuai dengan PostgreSQL → verifikasi `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (jangan cetak password ke log publik).
- `postgres` belum siap → pastikan menggunakan `docker compose up -d --wait` agar `condition: service_healthy` menunggu DB siap.

### C. `worker` Unhealthy atau Tidak Memproses Antrean Tugas

**Gejala:** Tugas tetap berstatus `queued` atau status container `worker` menjadi `unhealthy`.

**Diagnosis:**
```bash
# 1. Cek log worker (harus memuat "worker started")
docker compose logs --tail=100 worker

# 2. Jalankan healthcheck worker secara manual
docker compose exec -T worker /usr/local/bin/worker-healthcheck.sh

# 3. Verifikasi kepemilikan & izin tulis workspace (harus UID 10001)
docker compose exec -T worker id
docker compose exec -T worker ls -ld /app/backend/workspaces /app/backend/crates/shared
```

**Penyebab Umum:**
- `workspaces_data` pernah dibuat oleh container root sehingga UID `10001` tidak bisa menulis → perbaiki ownership volume dengan container helper sementara:
  ```bash
  docker run --rm -v <nama_volume_workspaces>:/target alpine:3.20 chown -R 10001:10001 /target
  ```
- `worker` gagal terhubung ke `postgres` → cek jaringan `backend_net` / `data_net` dan `DATABASE_URL`.

### D. Artefak Tugas Mengembalikan `404` di `core-api`

**Gejala:** `worker` berhasil membuat file artefak, tetapi `GET /api/v1/tasks/:task_id/artifacts` mengembalikan daftar kosong atau `404`.

**Diagnosis:**
1. Cek isi volume dari kedua container:
   ```bash
   docker compose exec -T worker ls -la /app/backend/workspaces
   docker compose exec -T core-api ls -la /app/backend/workspaces
   ```
2. Pastikan direktori anchor `/app/backend/crates/shared` ada di kedua container (dibutuhkan oleh `canonicalize()` pada `workspace::root()` sebelum `WORKSPACES_DIR` didukung langsung di Rust):
   ```bash
   docker compose exec -T core-api test -d /app/backend/crates/shared && echo OK
   ```
3. Pastikan kedua service me-mount named volume `workspaces_data` yang **sama**.

### E. Render Video FFmpeg Gagal di `worker` (Runtime Linux)

**Gejala:** Tool `render_short_video` gagal menjalankan `ffmpeg`, `ffprobe`, atau `python`.

**Diagnosis:**
```bash
docker compose exec -T worker ffmpeg -version | head -n 2
docker compose exec -T worker ffprobe -version | head -n 2
docker compose exec -T worker python --version
docker compose exec -T worker fc-list | head -n 5
```

**Catatan Kendala Runtime Linux yang Diketahui:**
- Image `worker` menyertakan `ffmpeg`, `ffprobe`, `fontconfig`, `fonts-dejavu-core`, dan symlink `python -> python3`.
- Paket Python opsional `edge_tts` tidak dibundel di image default agar ukuran container kecil dan tidak bergantung pada layanan eksternal tak resmi; jika TTS dibutuhkan, `render_short_video` dapat fallback tanpa audio atau menerima `audio_url`.
- Jika `tmpfs` `/tmp` (512 MB) penuh saat rendering video berdurasi panjang, tingkatkan ukuran `tmpfs` `/tmp` pada service `worker`.

### F. Frontend Mengembalikan `502 Bad Gateway` pada `/api/*`

**Gejala:** Halaman HTML terbuka (`200`), tetapi panggilan ke `/api/v1/*` gagal dengan `502`.

**Diagnosis:**
```bash
docker compose logs --tail=50 frontend core-api
docker compose exec -T frontend wget -qO- http://core-api:3001/api/v1/auth/setup
```
Pastikan `core-api` berstatus `healthy` dan tergabung di jaringan `frontend_net` (dev) atau `app_net` (prod).

---

## 3. Diagnosis Kegagalan CI GitHub Actions

- **`rust-fmt` gagal:** Terdapat file Rust yang belum diformat dengan `cargo fmt`. Perbaikan harus dilakukan oleh jalur BE pada `backend/`.
- **`frontend-test` atau `qa-regression` berstatus `skipped` di branch fitur:** Normal jika runner S2-10 (`frontend/package.json#scripts.test`) atau S2-08/09 (`tests/sprint2/run.py`) belum digabungkan ke branch tersebut. Pada branch `main` dan `integration/*`, keduanya wajib ada dan gagal jika tidak tersedia.
- **Jangan pernah** menonaktifkan assertion atau menambahkan `continue-on-error: true` untuk menutupi kegagalan CI.
