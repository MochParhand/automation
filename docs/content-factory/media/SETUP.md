# Setup Media Engine (Content Factory)

Panduan instalasi lokal dan kontainer **Content Factory Media Engine** tanpa ketergantungan pada API berbayar atau layanan cloud eksternal.

## 1. Kebutuhan Perangkat Lunak (Open Source, CPU-First)

| Komponen | Kegunaan | Status Wajib |
| --- | --- | --- |
| **FFmpeg & FFprobe** | Pemotongan, smart crop, `zoompan`, `xfade`, `sidechaincompress`, `loudnorm`, `ass` burn-in, QC | Wajib |
| **Python 3** (`>= 3.10`) | Orkestrasi pipeline, CLI `python -m media`, antrean render, QC JSON | Wajib |
| **Font Open-Source** | `fonts-dejavu-core`, `fonts-liberation`, atau font sistem / `media/assets/fonts/*.ttf` | Wajib |
| **Pillow** | Pembuatan badge/overlay RGBA opsional (otomatis fallback stdlib PNG bila tidak terpasang) | Opsional |
| **faster-whisper / whisper** | Transkripsi subtitle lokal CPU dari file voice-over bila transkrip tidak disediakan | Opsional |

## 2. Verifikasi Lokal

Dari root repository:

```bash
ffmpeg -version
ffprobe -version
python3 -m media templates
```

Menjalankan seluruh tes unit & end-to-end berbasis aset sintetis lokal:

```bash
python3 -m unittest media/tests/test_media_engine.py -v
```

*(Catatan laptop dengan ruang disk terbatas: variabel opsional `MEDIA_MIN_FREE_MB=50` dapat dipakai saat pengujian lokal; nilai default produksi/CI adalah `100` MB).*

Menjalankan benchmark lokal (15s, 30s, 60s `1080x1920`, otomatis membersihkan output sementara):

```bash
python3 -m media benchmark --json
```

## 3. Menjalankan Melalui Docker (`docker/media`)

Validasi dan build image media terisolasi non-root (`UID/GID 10001`):

```bash
docker compose -f docker/media/docker-compose.media.yml config --quiet
docker build -f docker/media/Dockerfile -t automation-content-factory-media:local .
```

Untuk menyertakan `faster-whisper` CPU di image:

```bash
docker build --build-arg INSTALL_WHISPER=true -f docker/media/Dockerfile -t automation-content-factory-media:whisper .
```

Menjalankan render satu job JSON di dalam workspace bersama backend:

```bash
docker run --rm --user 10001:10001 \
  -v "$(pwd)/backend/workspaces:/app/backend/workspaces" \
  automation-content-factory-media:local \
  render --input /app/backend/workspaces/<task_id>/job.json --output-dir /app/backend/workspaces/<task_id>
```
