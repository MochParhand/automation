# Benchmark Rendering Lokal (`BENCHMARK.md`)

Pengukuran dilakukan secara aktual menggunakan aset sintetis lokal bebas hak cipta melalui perintah `python -m media benchmark --json` (encoding CPU `libx264`, preset `veryfast`, `1080x1920`, `30 FPS`, pixel format `yuv420p`, audio `aac` 48 kHz + inspeksi penuh `ffprobe` & Quality Control).

## Hasil Pengukuran Aktual

| Skenario | Durasi Target / Aktual | Resolusi & FPS | Waktu Rendering | CPU Time | Peak RAM | Ukuran File | Status QC |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| **15s Multi-Scene (Video + Gambar, Narasi, Subtitle)** | 15s / `15.00s` | `1080x1920` @ `30.0 FPS` | `14.623s` | `35.828s` | `793.24 MB` | `1.31 MB` (`1,368,734 B`) | **PASS** (`COMPLETED`) |
| **30s Multi-Scene + BGM + Ducking + Logo** | 30s / `30.07s` | `1080x1920` @ `30.0 FPS` | `29.235s` | `68.312s` | `839.36 MB` | `2.31 MB` (`2,424,495 B`) | **PASS** (`COMPLETED`) |
| **60s Target MVP (Video + 3 Gambar, Narasi, Subtitle, BGM, Ducking, Logo, Intro & Outro)** | 60s / `59.90s` | `1080x1920` @ `30.0 FPS` | `62.712s` | `147.406s` | `915.91 MB` | `14.45 MB` (`15,156,860 B`) | **PASS** (`COMPLETED`) |

## Ringkasan Pengamatan

- Kecepatan rendering CPU berada pada rasio ~`1.0x` real-time (~62.7 detik untuk menghasilkan video Full HD vertikal 60 detik siap terbit).
- Penggunaan memori puncak tetap di bawah **1 GB** (`793 MB`–`916 MB` per job), sehingga konfigurasi default `RenderQueue(max_workers=2)` aman untuk host dengan RAM 4–8 GB.
- Ukuran berkas `60s` (`14.45 MB`) masih jauh di bawah batas unggah `25 MB` milik tool `youtube_upload` backend.
- Seluruh berkas sementara (`cf_media_*`) dibersihkan otomatis setiap akhir eksekusi.
