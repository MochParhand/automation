# Panduan Setup Lokal & Lingkungan Pengujian

Dokumen ini menjelaskan cara menyiapkan, menjalankan, dan menghentikan seluruh layanan **AI Command Center (`MochParhand/automation`)** secara aman dan reproducible pada lingkungan development maupun automated testing.

## 1. Prasyarat

- **Docker Engine** >= 24.0 dan **Docker Compose v2+** (`docker compose version`)
- **Git**
- Opsional untuk pengembangan langsung di host (tanpa container aplikasi):
  - Rust toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)
  - Node.js 22 LTS dan `npm`
  - Python 3.10+ (untuk runner QA `tests/sprint2/run.py`)
- Port loopback host yang tersedia (default development):
  - `127.0.0.1:5432` — PostgreSQL 16
  - `127.0.0.1:3001` — Rust `core-api`
  - `127.0.0.1:5173` — Frontend PWA (Nginx + reverse proxy `/api/` ke port internal container `8080`)

> **Catatan Keamanan:** Seluruh binding port development dikunci ke `127.0.0.1` (loopback). Jangan mengubah binding menjadi `0.0.0.0` atau membuka akses publik untuk lingkungan development.

---

## 2. Pemisahan Konfigurasi Environment

Konfigurasi dipisahkan secara eksplisit ke tiga profil template di folder `docker/`:

| Lingkungan | File Compose | Template Env | Database | Tujuan |
| --- | --- | --- | --- | --- |
| **Development** | `docker-compose.yml` | `docker/.env.dev.example` | `automation` (persistent `postgres_data`) | Pengembangan harian lokal di `127.0.0.1` |
| **Automated Testing** | `docker/docker-compose.test.yml` | `docker/.env.test.example` | `automation_test` (`tmpfs` terisolasi) | Pengujian integrasi/QA/CI tanpa menyentuh data user |
| **Production** | `docker/docker-compose.prod.yml` | `docker/.env.prod.example` | `automation_prod` (tanpa default password) | Deployment single VPS di belakang reverse proxy TLS |

### Menyiapkan File `.env` Lokal (Opsional)

Untuk development standar tanpa provider berbayar, `docker-compose.yml` dapat langsung dijalankan tanpa `.env`. Jika ingin menyesuaikan port atau variabel lokal:

```bash
cp docker/.env.dev.example .env
# Edit .env sesuai kebutuhan lokal. Jangan pernah commit .env ke Git.
```

---

## 3. Menjalankan Semua Layanan (Development)

### A. Validasi Konfigurasi & Build Image

```bash
docker compose config --quiet
docker compose build
```

### B. Menjalankan Stack Hingga Semua Service Sehat (`--wait`)

Urutan startup dijaga otomatis melalui `depends_on` dengan `condition: service_healthy`:
`postgres` → `core-api` (menjalankan migrasi SQLx) → `worker` & `frontend`.

```bash
docker compose up -d --wait
docker compose ps
```

### C. Verifikasi Cepat

```bash
# 1. Cek kesiapan PostgreSQL
docker compose exec -T postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

# 2. Cek kesiapan Core API & database sebelum setup (/auth/setup tidak membutuhkan token)
curl -fsS http://127.0.0.1:3001/api/v1/auth/setup
# Output yang diharapkan: {"needs_setup":true} (atau false setelah admin dibuat)

# 3. Cek /health dengan token sesi (tanpa sesi harus mengembalikan 401)
curl -fsS -H "Authorization: Bearer <TOKEN_SESI>" http://127.0.0.1:3001/api/v1/health
# Output yang diharapkan: {"db":"connected","status":"ok"}

# 4. Cek Frontend dan proxy API lewat Nginx
curl -fsS -I http://127.0.0.1:5173/
curl -fsS http://127.0.0.1:5173/healthz
curl -fsS http://127.0.0.1:5173/api/v1/auth/setup
```

### D. Menjalankan Hanya PostgreSQL (Untuk Dev Rust/Vite Langsung di Host)

```bash
docker compose up -d --wait postgres
```

Volume `postgres_data` tetap kompatibel penuh dengan konfigurasi Sprint 1.

---

## 4. Menghentikan Layanan Tanpa Kehilangan Data

Gunakan **salah satu** perintah berikut agar volume `postgres_data` dan `workspaces_data` tetap utuh:

```bash
# Menghentikan container tanpa menghapus container atau volume
docker compose stop

# Atau menghentikan dan menghapus container/network, TETAP mempertahankan semua volume
docker compose down
```

> **PERINGATAN:** **JANGAN** menjalankan `docker compose down -v` pada environment development atau produksi yang berisi data pengguna, karena opsi `-v` menghapus volume `postgres_data` dan `workspaces_data` secara permanen.

Untuk menyalakan kembali layanan setelah dihentikan:

```bash
docker compose up -d --wait
```

---

## 5. Lingkungan Pengujian Terisolasi (Automated Testing)

Gunakan project name khusus dan file `docker/docker-compose.test.yml` agar tidak pernah memengaruhi database atau volume development:

```bash
# Jalankan stack uji terisolasi (port 127.0.0.1:55432 & 127.0.0.1:13001)
docker compose -p automation_test -f docker/docker-compose.test.yml up -d --wait

# Verifikasi kesiapan API uji (endpoint setup tanpa token & /health terautentikasi)
curl -fsS http://127.0.0.1:13001/api/v1/auth/setup

# Setelah pengujian selesai, bersihkan hanya environment uji
docker compose -p automation_test -f docker/docker-compose.test.yml down -v --remove-orphans
```

---

## 6. Catatan Shared Workspace & Kompatibilitas Linux

- Saat ini `backend/crates/shared/src/workspace.rs` masih menghitung path workspace berbasis compile-time `env!("CARGO_MANIFEST_DIR")`.
- `docker/Dockerfile.backend` mengompilasi workspace dari `/app/backend` sehingga `CARGO_MANIFEST_DIR` mengarah ke `/app/backend/crates/shared` dan `canonicalize()` memetakan artefak ke `/app/backend/workspaces`.
- Kedua container (`worker` sebagai `rw` dan `core-api` sebagai `ro`) berjalan dengan UID/GID non-root identik (`10001:10001`) dan me-mount named volume `workspaces_data` ke `/app/backend/workspaces`.
- Container `worker` menyertakan `ffmpeg`, `ffprobe`, `fontconfig`, `fonts-dejavu-core`, serta `python3` dengan symlink `/usr/local/bin/python` agar kompatibel di Linux.
