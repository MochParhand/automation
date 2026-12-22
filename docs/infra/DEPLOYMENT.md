# Panduan Deployment Produksi & Rollback

Dokumen ini menjadi acuan persiapan deployment produksi yang aman, reproducible, dan dapat di-rollback pada **Single VPS Ubuntu 24.04 LTS** (baseline 4 vCPU / 8 GB RAM / 80 GB NVMe).

> **Gerbang Pra-Deployment (Wajib Dipenuhi Sebelum Eksposur Publik):**
> Meskipun autentikasi/RBAC (`auth.rs`), pembatasan CORS (`FRONTEND_ORIGIN`), dan enkripsi API key provider AES-256-GCM (`secrets.rs`) sudah terintegrasi di `integration/sprint-2`, aplikasi **TIDAK BOLEH** dibuka ke internet publik sebelum:
> 1. Seluruh fitur & uji keamanan Sprint 2 (BE `S2-01..S2-04`, FE `S2-05..S2-10`, QA `S2-08..S2-09`, INF `S2-11..S2-13`) tergabung dan berstatus `PASS` di branch integrasi/CI (`T13`).
> 2. Hardening eksekusi tool worker dan proteksi SSRF (`INF-004`) terverifikasi; pastikan `ENABLE_WORKSPACE_COMMANDS=false` di produksi.
> 3. Reverse proxy TLS (HTTPS) + header keamanan aktif di depan `127.0.0.1:8080`, dan seluruh secret produksi disimpan di luar repo (`/etc/automation/prod.env`, `chmod 600`).

---

## 1. Arsitektur Produksi yang Direkomendasikan

```text
Internet (HTTPS :443, TLS 1.2+)
   │
   ▼
Reverse Proxy TLS (Caddy / Nginx di Host)
   │  forward hanya ke 127.0.0.1:8080
   ▼
[frontend] (nginx-unprivileged :8080, app_net)
   │  /api/* -> http://core-api:3001
   ▼
[core-api] (non-root :3001, app_net + data_net, workspaces_data:ro)
   │
   ▼
[postgres:16-alpine] (data_net internal:true, TANPA port host, postgres_data)
   ▲
   │
[worker] (non-root + FFmpeg, data_net + egress_net, workspaces_data:rw)
```

### Karakteristik Keamanan & Production Readiness di `docker/docker-compose.prod.yml`

- **Tanpa kredensial hardcoded (fail-fast):** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `APP_IMAGE_TAG`, `API_TOKEN`, `SECRET_ENCRYPTION_KEY`, dan `FRONTEND_ORIGIN` wajib diset melalui `${VAR:?error}` sehingga Compose langsung menolak startup jika ada konfigurasi yang tidak lengkap.
- **Validasi startup aplikasi:** `core-api` memvalidasi `SECRET_ENCRYPTION_KEY` (wajib 64 karakter hex untuk AES-256-GCM) dan `API_TOKEN` (minimal 32 karakter, bukan placeholder `replace-with-*` saat setup awal belum selesai).
- **Isolasi jaringan & port:** `data_net` memakai `internal: true`; `postgres`, `core-api`, dan `worker` tidak mengekspos port ke host sama sekali. Hanya `frontend` yang diikat ke `127.0.0.1:${FRONTEND_BIND_PORT:-8080}`.
- **Non-root & least privilege:** Seluruh container aplikasi memakai user non-root (`10001` untuk Rust, `101` untuk Nginx unprivileged), `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, dan `ENABLE_WORKSPACE_COMMANDS: "false"`.
- **Batas resource, koneksi DB & rotasi log:**
  - `mem_limit` & `pids_limit` aktif di semua layanan (`postgres` `1g`/256, `core-api` `256m`/128, `worker` `1536m`/256, `frontend` `128m`/64).
  - `restart: always` untuk pemulihan otomatis pasca-crash atau reboot host.
  - Pool SQLx memakai `max_connections(10)` per proses (`core-api` 10 + `worker` 10 = maks 20 koneksi aktif) dibandingkan `POSTGRES_MAX_CONNECTIONS=100` (menyisakan headroom aman untuk sesi admin, backup `pg_dump`, dan monitoring).
  - Driver log `json-file` dengan rotasi `max-size: 20m` dan `max-file: 5`.
- **CORS:** `core-api` membatasi origin lintas-domain hanya ke satu origin eksplisit `FRONTEND_ORIGIN` (wajib `https://<domain-produksi>`). Traffic utama melalui Nginx frontend bersifat same-origin (`/api/v1`), sehingga browser tidak memerlukan wildcard CORS.

---

## 2. Hardening Host VPS (Ubuntu 24.04 LTS)

1. **SSH & Firewall:**
   - Nonaktifkan login password SSH (`PasswordAuthentication no`, `PermitRootLogin no`) dan aktifkan `fail2ban`.
   - Aktifkan UFW default deny inbound; izinkan hanya port `443/tcp`, `80/tcp` (ACME/redirect HTTPS), dan SSH dari IP allowlist / Tailscale.
   - Karena Docker memodifikasi `iptables`, pastikan container hanya mengikat `127.0.0.1` (sudah diterapkan di `docker-compose.prod.yml`) dan tambahkan proteksi chain `DOCKER-USER` bila diperlukan.
2. **Swap & Disk:**
   - Sediakan swap 4 GB sebagai pengaman lonjakan memori saat rendering FFmpeg.
   - Pisahkan atau pantau ruang disk untuk `/var/lib/docker` dan direktori backup terenkripsi.
3. **Konfigurasi Environment Produksi (Di Luar Repo):**

```bash
sudo install -d -m 750 -o root -g deploy /etc/automation
sudo cp docker/.env.prod.example /etc/automation/prod.env
sudo chmod 600 /etc/automation/prod.env
# Generate nilai rahasia kuat:
#   POSTGRES_PASSWORD     -> openssl rand -hex 24
#   API_TOKEN             -> openssl rand -hex 32
#   SECRET_ENCRYPTION_KEY -> openssl rand -hex 32   (tepat 64 karakter hex)
# Isi FRONTEND_ORIGIN dengan https://<domain-produksi>
# Isi APP_IMAGE_TAG dengan Git SHA atau tag rilis immutable (JANGAN gunakan `latest`).
```

---

## 3. Prosedur Deployment / Release

### Langkah 1 — Backup Wajib Sebelum Perubahan

Selalu buat backup PostgreSQL sebelum memulai upgrade (lihat `docs/infra/BACKUP-RESTORE.md`):

```bash
COMPOSE_FILE=docker/docker-compose.prod.yml \
BACKUP_DIR=/var/backups/automation \
./docker/scripts/backup-postgres.sh
```

### Langkah 2 — Validasi Konfigurasi & Image Target

```bash
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml config --quiet
```

Jika menggunakan registry (mis. GHCR), pull image bertag immutable; atau build langsung dari commit/tag terverifikasi:

```bash
# Opsi A: Pull image immutable dari registry
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml pull

# Opsi B: Build dari source commit terverifikasi
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml build
```

### Langkah 3 — Catat Tag Sebelumnya (Untuk Rollback) & Jalankan Upgrade

```bash
# Simpan tag aktif saat ini sebelum upgrade
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml images > /var/backups/automation/last-known-good-images.txt

# Jalankan pembaruan layanan dan tunggu seluruh health check lulus
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml up -d --wait
```

### Langkah 4 — Verifikasi Pasca-Deployment

```bash
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml ps

# Verifikasi melalui loopback frontend/proxy (tanpa mengekspos DB/API)
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/api/v1/auth/setup

# Pastikan endpoint terproteksi menolak akses anonim (HTTP 401)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/v1/health

# Dengan token sesi admin/operator yang valid:
# curl -fsS -H "Authorization: Bearer <TOKEN_SESI>" http://127.0.0.1:8080/api/v1/health
```

Pastikan `/api/v1/auth/setup` mengembalikan JSON `{"needs_setup":false}` (atau `true` pada instalasi baru sebelum setup admin), `/api/v1/health` anonim mengembalikan `401`, `/api/v1/health` terautentikasi mengembalikan `{"status":"ok","db":"connected"}`, dan log `core-api` serta `worker` tidak menunjukkan error migrasi atau dekripsi secret.

---

## 4. Prosedur Rollback

### Skenario A — Rollback Aplikasi (Migrasi Kompatibel / Aditif)

Karena seluruh migrasi Sprint 2 bersifat aditif, rollback aplikasi cukup mengembalikan `APP_IMAGE_TAG` ke versi `last-known-good`:

```bash
# 1. Ubah APP_IMAGE_TAG di /etc/automation/prod.env ke SHA/tag sebelumnya
# 2. Terapkan kembali tanpa menghapus volume database atau workspace
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml up -d --wait --no-build

# 3. Verifikasi kesehatan layanan
docker compose --env-file /etc/automation/prod.env \
  -f docker/docker-compose.prod.yml ps
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/api/v1/auth/setup
```

### Skenario B — Rollback Aplikasi + Database (Kerusakan Data/Migrasi)

1. Hentikan `worker` dan `core-api` terlebih dahulu agar tidak ada penulisan baru:
   ```bash
   docker compose --env-file /etc/automation/prod.env \
     -f docker/docker-compose.prod.yml stop worker core-api
   ```
2. Validasi file backup terlebih dahulu ke database uji terisolasi (`*_test`) mengikuti `docs/infra/BACKUP-RESTORE.md`.
3. Setelah valid, pulihkan database target dari backup pra-upgrade yang sudah diverifikasi checksum-nya (pastikan `SECRET_ENCRYPTION_KEY` tetap sama agar kunci provider terenkripsi `enc:v1:` dapat didekripsi kembali).
4. Kembalikan `APP_IMAGE_TAG` ke versi sebelumnya, lalu jalankan `up -d --wait`.
5. Periksa `docker compose logs --tail=100 core-api worker` dan lakukan smoke test endpoint health.

---

## 5. Persyaratan Reverse Proxy & HTTPS (Contoh Caddy)

Syarat minimum reverse proxy produksi di depan `127.0.0.1:8080`:
- **HTTPS wajib (TLS 1.2+ / TLS 1.3)** dengan redirect otomatis HTTP `:80` → HTTPS `:443` dan sertifikat ACME otomatis.
- **Header keamanan:** `Strict-Transport-Security` (HSTS), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`.
- **Forwarding header & timeout:** Teruskan `Host`, `X-Real-IP`, `X-Forwarded-For`, dan `X-Forwarded-Proto`; sediakan read timeout minimal 120 detik untuk endpoint `test-llm` / unduh artefak.
- **Keselarasan CORS:** Set `FRONTEND_ORIGIN=https://app.domain-anda.example` agar konsisten dengan URL HTTPS publik.

```caddyfile
app.domain-anda.example {
    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }

    reverse_proxy 127.0.0.1:8080 {
        transport http {
            read_timeout 120s
        }
    }
}
```

Pastikan `SECRET_ENCRYPTION_KEY` dicadangkan secara aman di password manager/vault terpisah — kehilangan kunci ini menyebabkan API key provider terenkripsi (`enc:v1:`) di database tidak dapat didekripsi.
