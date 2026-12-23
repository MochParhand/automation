# Kontrak Integrasi Media Engine (`MEDIA-CONTRACT.md`)

Dokumen ini menetapkan kontrak resmi antara **backend (`worker` / `core-api`)** dan **Content Factory Media Engine (`media/`)**. Implementasi `render_short_video` lama di backend tetap dipertahankan; kontrak baru ini dipakai saat mengintegrasikan assembly multi-scene & Quality Control lanjutan.

## 1. Pembagian Tanggung Jawab Queue (Backend vs Media Engine)

Agar tidak terjadi antrean ganda atau klaim tugas ganda:
- **Backend Rust Worker (`crates/worker`)** memegang kepemilikan **Task Queue PostgreSQL** (lease, heartbeat, `claim_token`, anggaran divisi, dan approval gate `action_proposals` sebelum `youtube_upload` / publikasi).
- **Media Engine (`python3 -m media`)** bertugas secara deterministik memproses **eksekusi per job render** (`render` sinkron per task atau batch terbatas lewat `RenderQueue` dengan batas `max_workers` CPU) serta menghasilkan **Quality Report JSON**.
- **Aturan Publikasi:** Backend **wajib memeriksa** `publish_allowed == true` dan `status == "COMPLETED"` sebelum mengizinkan proposal publikasi/unggah (`youtube_upload`). Bila `status == "FAILED_QC"`, output **dilarang** diteruskan ke publikasi.

## 2. Cara Backend Memanggil Media Engine

### Opsi A — Subprocess CLI langsung (Direkomendasikan untuk 1 Task = 1 Render)

Worker menulis `job.json` ke direktori task `backend/workspaces/<task_id>/job.json`, lalu memanggil:

```bash
python3 -m media render \
  --input /app/backend/workspaces/<task_id>/job.json \
  --output-dir /app/backend/workspaces/<task_id> \
  --timeout 240
```

- Proses `core-api` / `worker` membaca stdout JSON terstruktur.
- Progres (`[  5%] normalizing_scenes` ... `[100%] COMPLETED`) opsional ditulis ke stderr bila flag `--progress` diaktifkan.

### Opsi B — Batch / Concurrency Queue Internal (`enqueue`)

```bash
python3 -m media enqueue \
  --inputs job1.json job2.json \
  --output-dir /app/backend/workspaces/<task_id> \
  --workers 2
```

### Opsi C — Inspeksi Quality Control Mandiri (`qc`)

```bash
python3 -m media qc --video output.mp4 --input job.json
```

## 3. Lokasi File & Kebijakan Non-Overwrite

- Input job & aset lokal/relatif: relatif terhadap `base_dir` (direktori file `job.json`), biasanya `backend/workspaces/<task_id>/`.
- Output MP4: `<output_dir>/<project_id>.mp4` atau path pada `output_format.output_path`.
  - `conflict_policy: "version"` (default): bila file sudah ada, otomatis menulis `<nama>-v2.mp4`, `<nama>-v3.mp4` tanpa menimpa file pengguna sebelumnya.
  - `conflict_policy: "fail"`: menolak dengan kode error `MEDIA_OUTPUT_EXISTS`.
- Output pendamping: `<stem>.qc.json` (Quality Report) dan `<stem>.srt` (bila subtitle aktif).

## 4. Kontrak Input JSON

```json
{
  "project_id": "proj-yt-001",
  "title": "3 Cara Menghemat Waktu Produksi Video",
  "template": "educational",
  "scenes": [
    {
      "type": "video",
      "path": "clip_intro.mp4",
      "duration_sec": 8.0,
      "trim_start_sec": 0.5,
      "crop_focus": "smart",
      "transition": "fade",
      "transition_duration_sec": 0.35,
      "caption": "Gunakan workflow otomatis agar produksi jauh lebih cepat."
    },
    {
      "type": "image",
      "path": "slide_2.jpg",
      "duration_sec": 12.0,
      "motion": "zoom_in",
      "transition": "wipeleft",
      "transition_duration_sec": 0.3,
      "caption": "Pastikan subtitle selalu berada di zona aman Shorts & Reels."
    }
  ],
  "voiceover": {
    "path": "narasi.wav",
    "sync_mode": "fit_scenes",
    "transcript": "Opsional teks narasi bila tidak memakai caption per scene.",
    "auto_transcribe": true
  },
  "subtitle": {
    "enabled": true,
    "path": null,
    "auto_generate": true,
    "language": "id",
    "cues": [],
    "max_chars_per_line": 26
  },
  "background_music": {
    "path": "bgm.wav",
    "volume": 0.16,
    "ducking": true,
    "fade_in_sec": 0.6,
    "fade_out_sec": 0.8
  },
  "logo": {
    "path": "logo.png",
    "position": "top_right",
    "opacity": 0.85,
    "scale_width_pct": 14.0,
    "margin_px": 48
  },
  "intro": {
    "enabled": true,
    "duration_sec": 1.8,
    "title": "3 Cara Menghemat Waktu"
  },
  "outro": {
    "enabled": true,
    "duration_sec": 1.8,
    "cta_text": "Simpan video ini sekarang"
  },
  "output_format": {
    "preset": "vertical",
    "fps": 30,
    "duration_target_sec": 45,
    "crf": 22,
    "encoder_preset": "veryfast",
    "conflict_policy": "version"
  }
}
```

Nilai `output_format.preset`: `"vertical"` (`1080x1920`, `9:16`), `"landscape"` (`1920x1080`, `16:9`), `"square"` (`1080x1080`, `1:1`).  
Nilai `output_format.duration_target_sec`: `15`, `30`, `45`, `60`, atau `90` (opsional; bila tidak diisi mengikuti total durasi scene/narasi).

## 5. Kontrak Output JSON (`render`)

```json
{
  "project_id": "proj-yt-001",
  "title": "3 Cara Menghemat Waktu Produksi Video",
  "status": "COMPLETED",
  "publish_allowed": true,
  "attempts": 1,
  "template": "educational",
  "output_path": "/app/backend/workspaces/<task_id>/proj-yt-001.mp4",
  "subtitle_path": "/app/backend/workspaces/<task_id>/proj-yt-001.srt",
  "quality_report_path": "/app/backend/workspaces/<task_id>/proj-yt-001.qc.json",
  "quality_report": {
    "passed": true,
    "status": "PASS",
    "publish_allowed": true,
    "metrics": {
      "width": 1080,
      "height": 1920,
      "fps": 30.0,
      "duration_sec": 45.0,
      "size_bytes": 11240512,
      "video_codec": "h264",
      "audio_codec": "aac",
      "pixel_format": "yuv420p",
      "black_ratio": 0.0,
      "max_volume_db": -10.5
    },
    "checks": {
      "decodable": { "passed": true },
      "resolution_and_format": { "passed": true },
      "duration": { "passed": true },
      "frame_rate": { "passed": true },
      "audio_available": { "passed": true },
      "audio_sync": { "passed": true },
      "black_frames": { "passed": true },
      "audio_clipping": { "passed": true },
      "subtitle_safe_area": { "passed": true },
      "file_size": { "passed": true }
    },
    "warnings": [],
    "blocking_reasons": []
  },
  "resources": {
    "wall_time_sec": 42.1,
    "cpu_time_sec": 98.4,
    "peak_memory_mb": 845.2
  },
  "subtitle_engine": "scene_captions",
  "audio": {
    "has_voiceover": true,
    "has_music": true,
    "ducked": true
  }
}
```

## 6. Status Rendering & Exit Code

| Status | Arti | Exit Code CLI | Boleh Publikasi |
| --- | --- | ---: | --- |
| `QUEUED` | Menunggu slot worker pada `RenderQueue` | — | Tidak |
| `RUNNING` | Sedang merender | — | Tidak |
| `COMPLETED` | Render & seluruh pemeriksaan QC `PASS` | `0` | **Ya** |
| `FAILED_QC` | Render selesai tetapi gagal satu atau lebih cek QC | `3` | **Tidak (Diblokir)** |
| `FAILED` | Error validasi, aset hilang, disk penuh, atau FFmpeg error | `1` / `2` | **Tidak** |

## 7. Daftar Kode Error Stabil (`MEDIA_*`)

| Code | Arti |
| --- | --- |
| `MEDIA_INVALID_SCHEMA` | Payload JSON tidak memenuhi skema (field wajib, durasi, resolusi, preset) |
| `MEDIA_INPUT_NOT_FOUND` | File gambar, video, voiceover, subtitle, BGM, atau logo tidak ditemukan |
| `MEDIA_TEMPLATE_NOT_FOUND` | Template nama atau file JSON tidak ditemukan |
| `MEDIA_TEMPLATE_INVALID` | Isi JSON template korup/tidak valid |
| `MEDIA_TOOL_MISSING` | Binary `ffmpeg` atau `ffprobe` tidak tersedia di `PATH` |
| `MEDIA_CORRUPT_INPUT` | `ffprobe` gagal membaca aset sumber |
| `MEDIA_INVALID_VIDEO` / `MEDIA_INVALID_AUDIO` | Aset sumber tidak memiliki stream video/audio yang dibutuhkan |
| `MEDIA_DISK_LOW` | Ruang disk di bawah ambang aman (`MEDIA_MIN_FREE_MB`, default 100 MB) |
| `MEDIA_OUTPUT_EXISTS` | Output target sudah ada dengan `conflict_policy: "fail"` |
| `MEDIA_SCENE_RENDER_FAILED` / `MEDIA_CARD_RENDER_FAILED` / `MEDIA_AUDIO_MIX_FAILED` / `MEDIA_FFMPEG_FAILED` | Proses FFmpeg gagal pada salah satu tahap assembly |
| `MEDIA_RENDER_TIMEOUT` | Rendering melewati batas timeout; aman untuk retry 1 kali |
| `MEDIA_JOB_NOT_FOUND` | `job_id` tidak ditemukan pada `RenderQueue` |
| `MEDIA_INTERNAL_ERROR` | Kegagalan tak terduga pada wrapper Python |
