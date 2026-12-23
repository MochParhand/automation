# Arsitektur Pipeline Rendering (`RENDERING.md`)

Mesin rendering berjalan di atas **FFmpeg** (CPU-first `libx264` + `aac`) dalam tiga tahap terisolasi berbasis direktori sementara (`cf_media_*`) yang selalu dibersihkan otomatis pada blok `finally`.

## 1. Alur Perakitan Video (`composer.py`)

1. **Penyelarasan Durasi Scene (`_compute_adjusted_scene_durations`):**
   - Jika `duration_target_sec` diisi (`15`, `30`, `45`, `60`, atau `90`), seluruh durasi scene diskalakan proporsional dengan mengompensasi durasi overlap transisi `xfade` dan kartu intro/outro agar total akhir akurat mendekati target.
   - Jika `voiceover.sync_mode == "fit_scenes"` dan narasi lebih panjang dari scene, durasi scene diperpanjang otomatis.
2. **Normalisasi Per-Scene (`_normalize_scene`):**
   - **Gambar (`image`):** `scale` + `crop` `out_range=tv` lalu efek gerak `zoompan` (`zoom_in`, `zoom_out`, `pan_left`, `pan_right`, `static`) pada frame tunggal agar tidak memicu pengulangan frame ganda.
   - **Video (`video`):** pemotongan `trim_start_sec`, looping aman bila klip sumber lebih pendek, `smart` crop (bias vertikal 38% untuk menjaga area wajah/subjek atas), lalu konversi `fps` & `format=yuv420p` dengan `-color_range tv`.
3. **Kartu Intro & Outro Opsional:**
   - Dibuat dengan `color` backdrop + aksen bar template + teks terbungkus rapi. Font diselesaikan lintas OS melalui `resolve_font_name_and_file()` dan disalin lokal ke `work_dir` agar filter `drawtext` aman pada Windows maupun Linux.
4. **Mix Audio & Ducking (`audio.py`):**
   - Voice-over dan musik latar dinormalisasi ke stereo `48000 Hz`.
   - Saat voice-over dan BGM aktif bersamaan (`ducking: true`), filter **`sidechaincompress`** menekan volume BGM secara dinamis saat narasi berbunyi, lalu disatukan lewat `amix` dan **`loudnorm=I=-14:TP=-1.5:LRA=11`** agar bebas clipping.
   - Bila tanpa audio, engine membuat `anullsrc` stereo sehingga stream AAC tetap hadir secara konsisten.
5. **Subtitle & Zona Aman (`subtitle.py`):**
   - Sumber subtitle berurutan: file eksternal (`.srt`/`.ass`) → daftar `cues` → transkripsi lokal `faster-whisper`/`openai-whisper` CPU → penjadwalan otomatis per `caption` scene atau pemecahan kalimat `transcript`.
   - File `.ass` menetapkan `PlayResX`/`PlayResY` sesuai kanvas output dan margin aman media sosial (`MarginL >= 90`, `MarginR >= 150`, `MarginV >= 440` untuk `1080x1920`).
6. **Penyatuan Akhir & Staging Atomik:**
   - Klip digabung melalui rantai `xfade` (atau `concat` bila `transition=none`), ditambah overlay logo opsional dengan alfa opacity, burn-in subtitle `ass`, dan di-encode ke `staged_output.mp4` (`libx264`, `-profile:v high`, `-level 4.1`, `-pix_fmt yuv420p`, `-color_range tv`, `-movflags +faststart`).
   - File dipindahkan dari staging ke path tujuan **hanya lewat `reserve_safe_output_path()`** setelah lolos pengecekan konflik nama.

## 2. Quality Control Gate (`qc.py`)

Setiap output diperiksa otomatis terhadap 10 cek:
1. `decodable` (`ffmpeg -v error -i ... -f null -`)
2. `resolution_and_format` (lebar×tinggi tepat, `h264`, `yuv420p`)
3. `duration` (`|actual - expected| <= 0.75s`)
4. `frame_rate` (`|fps - target| <= 0.5`)
5. `audio_available` (`aac` stereo tersedia)
6. `audio_sync` (selisih durasi audio vs video `<= 0.45s`)
7. `black_frames` (`blackdetect=d=0.6:pix_th=0.04` rasio frame hitam `<= 15%`)
8. `audio_clipping` (`volumedetect` `max_volume < -0.05 dB`)
9. `subtitle_safe_area` (verifikasi `PlayResX/Y`, estimasi lebar garis teks vs lebar aman, dan margin minimum TikTok/Reels/Shorts)
10. `file_size` (`10 KB .. 100 MB`)
