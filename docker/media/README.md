# Docker Media Runtime (`docker/media`)

Konfigurasi kontainer non-root khusus **Content Factory Media Engine** (`FFmpeg`, `FFprobe`, `Python 3.12`, `Pillow`, `fonts-dejavu-core`, `fonts-liberation`, dan opsi build `INSTALL_WHISPER=true` untuk `faster-whisper` CPU).

## Validasi & Build

Dari root repository:

```bash
docker compose -f docker/media/docker-compose.media.yml config --quiet
docker build -f docker/media/Dockerfile -t automation-content-factory-media:local .
```

Untuk mengaktifkan `faster-whisper` lokal di dalam image:

```bash
docker build --build-arg INSTALL_WHISPER=true -f docker/media/Dockerfile -t automation-content-factory-media:whisper .
```

## Menjalankan Render Terisolasi

```bash
docker run --rm --user 10001:10001 \
  -v "$(pwd)/backend/workspaces:/app/backend/workspaces" \
  automation-content-factory-media:local \
  render --input /app/backend/workspaces/<task_id>/job.json --output-dir /app/backend/workspaces/<task_id>
```
