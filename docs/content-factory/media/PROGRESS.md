# Progres Content Factory Media Engine (`PROGRESS.md`)

**Status:** `READY_FOR_REVIEW`  
**Branch:** `feature/content-factory-media`  
**Basis:** `origin/integration/sprint-2` (`06d4080aa081939bf5050561cb178d58b720648f`)

## Audit Implementasi Existing

- `backend/crates/worker/src/tools/render_short_video.rs` sudah mendukung 1 visual latar (`720x1280` atau `1280x720`), `24 FPS`, fallback gradien + `drawtext` sederhana, durasi `3–60` detik, serta tidak disentuh agar fitur lama tetap utuh.
- `docker/Dockerfile.backend` menyediakan runtime `debian:bookworm-slim` non-root (`10001:10001`) dengan `ffmpeg`, `fontconfig`, `fonts-dejavu-core`, dan `python3`.

## Pencapaian Tahap 1–8

- **Tahap 1 (Media Engine):** Mesin CPU berbasis FFmpeg 9.1 / FFprobe + Python 3 (`Pillow` & `faster-whisper`/`whisper` opsional dengan fallback murni Python/narasi lokal).
- **Tahap 2 (Video Assembly):** Multi-scene video + gambar, pemotongan `trim_start_sec`, `smart` crop (`38%` vertical bias), scaling, Ken Burns (`zoom_in`, `zoom_out`, `pan_left`, `pan_right`, `static`), transisi `xfade`, sinkronisasi narasi (`fit_scenes`, `trim_to_video`, `pad_silence`), BGM + `sidechaincompress` ducking + `loudnorm` EBU R128, subtitle `.ass`/`.srt` otomatis, watermark logo opsional, serta intro/outro opsional.
- **Tahap 3 (Templates):** 6 template JSON (`educational`, `facts`, `storytelling`, `motivation`, `product_review`, `news_summary`) dapat dikustomisasi tanpa ubah source code.
- **Tahap 4 (Output Formats):** Default `1080x1920`, `9:16`, MP4 `H.264` (`libx264`), `AAC` 48 kHz, `30 FPS`, `yuv420p` (`color_range=tv`), mendukung target durasi `15s`, `30s`, `45s`, `60s`, `90s` serta preset `landscape` (`1920x1080`) dan `square` (`1080x1080`).
- **Tahap 5 (Quality Control):** 10 pemeriksaan otomatis dengan JSON Quality Report dan pemblokiran publikasi (`FAILED_QC`, `publish_allowed: false`) bila gagal.
- **Tahap 6 (Performance & Queue):** `RenderQueue` dengan batas concurrency, timeout, pelaporan progres, guard ruang disk (`MEDIA_MIN_FREE_MB`), pemantauan CPU/RAM, safe retry 1x untuk error transien FFmpeg/timeout, pembersihan temp dir, serta pencegahan overwrite (`conflict_policy: "version" | "fail"`).
- **Tahap 7 (Pengujian & Benchmark):**
  - `python -m unittest media/tests/test_media_engine.py -v`: **5 passed; 0 failed** (`exit code 0`).
  - `python -m media benchmark --json`: **3/3 skenario PASS QC** (`all_qc_passed: true`, `15s`, `30s`, `60s` MVP vertikal `1080x1920`).
  - `docker compose -f docker/media/docker-compose.media.yml config --quiet`: **exit code 0**.
- **Tahap 8 (Dokumentasi):** Lengkap pada `docs/content-factory/media/{SETUP,MEDIA-CONTRACT,RENDERING,TEMPLATES,BENCHMARK,PROGRESS}.md`.

## Catatan Koordinasi Lintas Tim

- Integrasi pemanggilan `python3 -m media render` dari tool baru/lanjutan di `backend/crates/worker` belum dilakukan pada branch ini karena area kepemilikan terbatas di `media/**`, `docker/media/**`, dan `docs/content-factory/media/**`. Pemilik backend dapat mengonsumsi CLI sesuai `MEDIA-CONTRACT.md`.
- Pada host lokal Windows beruang disk ketat (~110 MB bebas saat uji), benchmark & unit test dijalankan dengan `MEDIA_MIN_FREE_MB=50`; nilai default di kode tetap `100` MB.
