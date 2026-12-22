# Panduan Deployment Produksi & Rollback

Dokumen ini menjadi acuan persiapan deployment produksi yang aman, reproducible, dan dapat di-rollback pada **Single VPS Ubuntu 24.04 LTS** (baseline 4 vCPU / 8 GB RAM / 80 GB NVMe).

> **Gerbang Pra-Deployment (Wajib Dipenuhi Sebelum Eksposur Publik):**
> Berdasarkan hasil audit Sprint 1 dan batasan Sprint 2, aplikasi **TIDAK BOLEH** dibuka ke internet publik sebelum:
> 1. Autentikasi API dan pembatasan `CORS_ALLOWED_ORIGINS` diterapkan di `core-api` (`INF-002`).
> 2. Enkripsi secret di database / pemindahan API key provider keluar dari plaintext DB selesai (`INF-003`).
> 3. Eksekusi tool worker dan proteksi SSRF diperkuat (`INF-004`).
> 4. Seluruh suite uji integrasi Sprint 2 (BE, FE, QA, INF) berstatus `PASS` di branch integrasi.

---

## 1. Arsitektur Produksi yang Direkomendasikan

```text
Internet (HTTPS :443)
   │
   ▼
Reverse Proxy TLS + Auth (Caddy / Nginx di Host)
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

### Karakteristik Keamanan di `docker/docker-compose.prod.yml`

- **Tanpa kredensial hardcoded:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, dan `APP_IMAGE_TAG` menggunakan syntax `${VAR:?error}` sehingga Compose langsung gagal cepat jika ada yang belum diset.
- **Isolasi jaringan:** `data_net` memakai `internal: true` dan `postgres` tidak mengekspos port ke host sama sekali. `core-api` dan `worker` juga tidak mengekspos port ke host.
- **Non-root & least privilege:** Seluruh container aplikasi memakai user non-root, `read_only: true`, `cap_drop: [ALL]`, dan `no-new-privileges:true`.
- **Batas resource & rotasi log:** `mem_limit`, `pids_limit`, serta driver `json-file` (`max-size: 20m`, `max-file: 5`) aktif di semua layanan.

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
# Isi nilai rahasia kuat (contoh password: `openssl rand -hex 32`)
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
curl -fsS http://127.0.0.1:8080/api/v1/health
```

Pastikan `status` adalah `ok`, `db` adalah `connected`, dan log `core-api` serta `worker` tidak menunjukkan error migrasi atau koneksi.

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
curl -fsS http://127.0.0.1:8080/api/v1/health
```

### Skenario B — Rollback Aplikasi + Database (Kerusakan Data/Migrasi)

1. Hentikan `worker` dan `core-api` terlebih dahulu agar tidak ada penulisan baru:
   ```bash
   docker compose --env-file /etc/automation/prod.env \
     -f docker/docker-compose.prod.yml stop worker core-api
   ```
2. Validasi file backup terlebih dahulu ke database uji terisolasi (`*_test`) mengikuti `docs/infra/BACKUP-RESTORE.md`.
3. Setelah valid, pulihkan database target dari backup pra-upgrade yang sudah diverifikasi checksum-nya.
4. Kembalikan `APP_IMAGE_TAG` ke versi sebelumnya, lalu jalankan `up -d --wait`.
5. Periksa `docker compose logs --tail=100 core-api worker` dan lakukan smoke test endpoint health.

---

## 5. Contoh Reverse Proxy Host (Caddy)

```caddyfile
app.domain-anda.example {
    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "SAMEORIGIN"
        Referrer-Policy "strict-origin-when-cross-origin"
    }

    reverse_proxy 127.0.0.1:8080
}
```

Pastikan TLS aktif dan akses administratif dilindungi lapisan autentikasi sebelum mengarahkan DNS publik.
