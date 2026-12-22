# Panduan Backup & Restore PostgreSQL dan Workspace

Dokumen ini menjelaskan prosedur backup berkala, verifikasi checksum, serta uji restore ke **database pengujian terisolasi (`*_test`)** tanpa menyentuh database aktif atau data pengguna.

---

## 1. Komponen Data yang Harus Dicadangkan

| Komponen | Lokasi Volume | Strategi Backup | Target RPO |
| --- | --- | --- | --- |
| **Database PostgreSQL 16** | `postgres_data` (`/var/lib/postgresql/data`) | `pg_dump --format=custom --compress=6` + `sha256sum` | <= 24 jam (harian; tingkatkan ke WAL archiving untuk <= 15 menit) |
| **Artefak Workspace** | `workspaces_data` (`/app/backend/workspaces`) | Sinkronisasi incremental (`tar`/`rclone`/`restic`) | <= 24 jam |
| **Konfigurasi Infrastruktur** | Repository Git (`docker-compose*.yml`, `docker/`) | Version control Git | 0 detik |
| **File Secret (`/etc/automation/prod.env`)** | Host di luar Git | Password manager / enkripsi terpisah (SOPS/age) | 0 detik |

---

## 2. Backup PostgreSQL

Repositori menyediakan skrip siap pakai [`docker/scripts/backup-postgres.sh`](../../docker/scripts/backup-postgres.sh) yang menggunakan kredensial internal container tanpa mencetak secret ke terminal atau log.

### A. Menjalankan Backup Manual (Development)

```bash
BACKUP_DIR=./backups ./docker/scripts/backup-postgres.sh
```

Output:
- `./backups/postgres-<YYYYMMDDTHHMMSSZ>.dump` (PostgreSQL custom format terkompresi)
- `./backups/postgres-<YYYYMMDDTHHMMSSZ>.dump.sha256` (checksum integritas)

> **Catatan:** Jangan pernah commit folder `backups/` atau file `.dump` ke Git.

### B. Menjalankan Backup untuk Project / Compose Spesifik

```bash
COMPOSE_PROJECT_NAME=automation_prod \
COMPOSE_FILE=docker/docker-compose.prod.yml \
BACKUP_DIR=/var/backups/automation \
./docker/scripts/backup-postgres.sh
```

### C. Backup Manual Menggunakan `docker compose exec`

```bash
mkdir -p ./backups
docker compose exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=6 --no-owner --no-privileges' \
  > "./backups/postgres-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### D. Backup Volume Artefak `workspaces_data` (Read-Only Snapshot)

```bash
docker run --rm \
  -v automation_workspaces_data:/source:ro \
  -v "$(pwd)/backups:/backup" \
  alpine:3.20 \
  tar -czf "/backup/workspaces-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /source .
```

*(Sesuaikan prefix nama volume `automation_workspaces_data` dengan `docker volume ls`.)*

---

## 3. Restore ke Database Pengujian Terisolasi (`*_test`)

Gunakan skrip [`docker/scripts/restore-postgres-test.sh`](../../docker/scripts/restore-postgres-test.sh). Skrip ini **secara ketat menolak** nama database target yang tidak berakhiran `_test` sehingga database utama tidak dapat tertimpa secara tidak sengaja.

```bash
./docker/scripts/restore-postgres-test.sh \
  ./backups/postgres-20261222T120000Z.dump \
  automation_restore_test
```

Skrip akan melakukan langkah berikut secara otomatis:
1. Memverifikasi checksum `.sha256` (jika tersedia).
2. Memastikan nama database target berakhiran `_test` dan hanya memuat karakter aman `[a-zA-Z0-9_]`.
3. Membuat ulang database uji terisolasi (`DROP DATABASE IF EXISTS ...; CREATE DATABASE ...`).
4. Menjalankan `pg_restore --no-owner --no-privileges --exit-on-error`.
5. Menampilkan daftar tabel publik hasil restore untuk verifikasi cepat.

### Verifikasi Baris Data Uji Pasca-Restore

```bash
docker compose exec -T postgres sh -c \
  'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d automation_restore_test -c "SELECT count(*) AS divisions_count FROM divisions;"'
```

### Membersihkan Database Uji Setelah Verifikasi

```bash
docker compose exec -T postgres sh -c \
  'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS automation_restore_test;"'
```

---

## 4. Jadwal Backup Otomatis & Enkripsi Offsite (Rekomendasi Produksi)

Untuk VPS produksi, jadwalkan backup harian (mis. via `systemd timer` atau `cron` pada pukul 02:00 UTC), enkripsi file `.dump` dengan `age` atau `gpg` sebelum diunggah ke object storage offsite (S3/R2/Backblaze B2), dan terapkan retensi (mis. 7 harian, 4 mingguan).

Contoh entri cron (`/etc/cron.d/automation-backup`):

```cron
0 2 * * * root COMPOSE_FILE=/opt/automation/docker/docker-compose.prod.yml BACKUP_DIR=/var/backups/automation /opt/automation/docker/scripts/backup-postgres.sh >> /var/log/automation-backup.log 2>&1
```

Lakukan **drill uji restore** ke database `*_test` minimal sebulan sekali untuk memastikan backup benar-benar dapat dipulihkan.
