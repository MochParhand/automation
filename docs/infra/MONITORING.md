# Panduan Monitoring & Observabilitas

Dokumen ini menjelaskan cara memantau kesehatan layanan, penggunaan CPU, RAM, storage, serta log operasional untuk **AI Command Center (`MochParhand/automation`)** pada lingkungan lokal maupun single VPS.

---

## 1. Pemantauan Health Check

Setiap layanan memiliki `HEALTHCHECK` terpasang:

| Service | Mekanisme Health Check | Indikator Sehat |
| --- | --- | --- |
| `postgres` | `pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"` | Exit code `0` (`accepting connections`) |
| `core-api` | `GET http://127.0.0.1:3001/api/v1/auth/setup` *(container probe)* & `GET /api/v1/health` *(dengan Bearer session)* | HTTP `200` (`{"needs_setup":...}`) pada probe container; `{"status":"ok","db":"connected"}` pada probe terautentikasi (`401` tanpa sesi) |
| `worker` | `/usr/local/bin/worker-healthcheck.sh` | PID 1 = `worker`, `/app/backend/workspaces` writable, TCP DB reachable |
| `frontend` | `GET http://127.0.0.1:8080/healthz` | HTTP `200` (`ok`) |

Pemeriksaan satu baris status seluruh container:

```bash
docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
```

---

## 2. Pemantauan CPU, RAM, dan I/O Container

### Snapshot Sekali Jalan

```bash
docker stats --no-stream --format \
  "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}\t{{.PIDs}}"
```

### Ambang Batas Baseline (Single VPS 4 vCPU / 8 GB RAM)

| Service | `mem_limit` Produksi | Ambang Peringatan (Warn) | Ambang Kritis (Crit) |
| --- | --- | --- | --- |
| `postgres` | `1g` | RAM > 75% atau koneksi > 80 | RAM > 90% atau `pg_isready` gagal |
| `core-api` | `256m` | RAM > 180 MB atau latensi `/health` > 500ms | RAM > 220 MB atau HTTP 5xx berulang |
| `worker` | `1536m` | RAM > 1.1 GB (saat FFmpeg) atau antrean `queued` menumpuk | OOMKill (`Exit 137`) atau healthcheck gagal |
| `frontend` | `128m` | RAM > 90 MB | HTTP 5xx > 1% |

---

## 3. Pemantauan Storage & Retensi Disk

Storage VPS paling cepat terisi oleh tiga sumber: **Docker images/cache**, **PostgreSQL WAL/data**, dan **artefak `workspaces_data`** (terutama file `.mp4` hasil FFmpeg).

```bash
# 1. Kapasitas filesystem host
df -h / /var/lib/docker

# 2. Penggunaan disk oleh Docker (image, container, volume, build cache)
docker system df -v

# 3. Ukuran volume artefak workspace
docker compose exec -T worker du -sh /app/backend/workspaces

# 4. Ukuran database PostgreSQL dan 5 tabel terbesar
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size;
SELECT relname AS table_name, pg_size_pretty(pg_total_relation_size(relid)) AS total_size
FROM pg_catalog.pg_statio_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 5;"'
```

**Ambang Peringatan Disk:**
- **Warning:** penggunaan partisi >= 75% → bersihkan build cache lama (`docker builder prune --filter "until=168h"`) dan tinjau retensi artefak lama.
- **Critical:** penggunaan partisi >= 85% → segera arsipkan/hapus artefak usang dan cegah PostgreSQL kehabisan ruang disk.

---

## 4. Pemantauan Log & Rotasi Log

Semua service pada `docker-compose.yml` dan `docker/docker-compose.prod.yml` menggunakan driver `json-file` dengan rotasi otomatis (`max-size: 10m`/`20m`, `max-file: 3`/`5`) untuk mencegah disk penuh akibat log.

```bash
# Mengikuti log realtime untuk core-api dan worker
docker compose logs -f --tail=100 core-api worker

# Mencari error dalam 1 jam terakhir
docker compose logs --since 1h core-api worker | grep -iE 'error|panic|failed' || true
```

### Keamanan Log

- Jangan pernah mengaktifkan debug dump untuk header `Authorization`, variabel `DATABASE_URL`, atau API key provider.
- Skrip healthcheck dan backup dirancang tidak mencetak isi variabel environment sensitif.

---

## 5. Pemantauan Antrean Tugas & Aktivitas Worker

Untuk mendeteksi tugas yang macet (`running` terlalu lama) atau antrean yang menumpuk (`queued`):

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
SELECT status, count(*) AS total, min(created_at) AS oldest_task
FROM tasks
GROUP BY status
ORDER BY status;"'
```

Indikator anomali:
- Tugas berstatus `queued` tidak berkurang dalam > 2 menit saat `worker` hidup → periksa log `worker` dan koneksi DB.
- Tugas berstatus `running` lebih dari 10 menit → cek apakah proses tool/FFmpeg menggantung atau worker mengalami OOM.

---

## 6. Rekomendasi Peningkatan Observabilitas Lanjutan

Setelah fase Sprint 2 selesai, disarankan menambahkan di sprint berikutnya:
1. Endpoint `/metrics` (format Prometheus) di `core-api` dan `worker` (latensi HTTP, jumlah task per status, durasi eksekusi).
2. Format log terstruktur JSON (`tracing_subscriber::fmt().json()`) di backend agar mudah diindeks oleh Loki/Vector.
3. Uptime probe eksternal (mis. Uptime Kuma / Healthchecks.io) terhadap endpoint `/healthz` dan alert ke Telegram/webhook saat terjadi downtime atau disk > 80%.
