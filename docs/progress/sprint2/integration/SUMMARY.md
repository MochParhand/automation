# Integrasi Sprint 2

**Status BLOCKED untuk T13.** Backend dan infrastructure sudah tergabung di `integration/sprint-2`. Gerbang CI frontend dan QA gagal karena runner masing-masing belum tersedia.

## Riwayat integrasi

| Referensi | Commit |
| --- | --- |
| Basis `origin/integration/sprint-2` saat fetch | `24cf431047cf987d93b6405cac0d7ed717b8ac57` |
| `origin/main` | `1d713f552445a270c6607a3322cd87625b35dc2b` |
| `origin/sprint2/backend` | `533fd866dd947c6bd9502bad21dc79584b58ea09` |
| `origin/sprint2/infrastructure` | `67505a7981132f6bfabae6bf4fc572dd959c25e3` |
| Merge gabungan | `a53874e8bd2e61a049e69e7b5a39dad67d8d54cd` |
| Revisi kode tervalidasi | `20341cdb7761b95d7d351825dfbef56db46f5784` |

Ketiga branch sumber menjadi leluhur commit gabungan. Worktree integrasi sudah berisi backend dan merge infrastructure `4563841` yang telah disiapkan. Merge tersebut diselesaikan sebelum mengambil perubahan Nginx dan runbook dari `67505a7`. Perubahan CI dan smoke test yang sudah ada ikut dicatat. Enam migrasi lama dan seluruh direktori `frontend/` identik dengan `main`.

## Validasi dan kompatibilitas

| Pemeriksaan | Bukti |
| --- | --- |
| `cargo fmt --all -- --check` | Lulus lokal dan di CI. Kegagalan formatting pada CI infrastructure `67505a7` sudah terselesaikan setelah backend digabungkan. |
| `cargo check --workspace --locked` dan `cargo clippy --workspace --all-targets --locked` | Lulus lokal dan di CI. Clippy lokal mencatat sembilan peringatan dari tool worker. |
| `npm ci` dan `npm run build` | Lulus lokal dan di CI, termasuk pemeriksaan TypeScript dan pembuatan bundle PWA. |
| `docker compose config --quiet` | Lulus untuk dev dan test, serta validasi produksi dengan nilai sintetis di CI. CI juga memastikan konfigurasi produksi menolak variabel wajib yang kosong. |
| Build image dan smoke test Compose | CI membangun core API, worker, dan frontend serta memverifikasi user non-root dan FFmpeg. PostgreSQL, API, dan worker mencapai status `healthy` pada stack uji. |
| PostgreSQL 16 dan migrasi | Koneksi lokal berhasil pada PostgreSQL 16.16. CI menguji skema kosong dan upgrade dari enam migrasi lama dengan task `waiting_approval` yang berisi hasil Unicode. Fixture memakai lock migrasi SQLx untuk mencegah benturan pembuatan ekstensi pada tes paralel. |
| Sesi, RBAC, Settings dan health API | CI menguji `401` untuk health anonim, `200` dengan sesi dan DB terhubung, akses viewer/member/admin, alias Settings, serta penyimpanan token Settings terenkripsi. |
| Heartbeat, approval dan `Idempotency-Key` | Tes backend menguji perebutan lease, pemulihan saat crash, penolakan penulisan dari worker lama, persetujuan dan replay paralel, konflik key, serta webhook tiruan yang tertahan sampai disetujui. Smoke test mengirim perintah dan mengonfirmasi aktivitas worker dengan hasil `waiting_approval` dan persetujuan akhir melalui API. |
| Shared workspace | Worker menulis artefak UTF-8 melalui tool lokal. API membaca isi yang sama dari volume bersama dengan mount baca saja. Docker memasang volume yang sama dalam mode tulis untuk worker. |
| Persistensi PostgreSQL dev | Project lokal sintetis memublikasikan port hanya di `127.0.0.1`. Baris uji bertahan setelah `stop` dan `up --wait` tanpa penghapusan volume. |

Tes Rust lokal gagal pada linker Windows `LNK1318` saat ruang disk habis. Linux GitHub Actions dipakai untuk verifikasi rangkaian Rust dan runtime Docker. Build Docker lokal dihentikan saat ruang disk habis, dan hanya cache hasil build Cargo di worktree integrasi yang dibersihkan. Pengujian memakai database dan kredensial sintetis serta provider loopback, tanpa API berbayar, upload nyata, atau akses database produksi.

## Hasil GitHub Actions

CI revisi `20341cd` selesai dengan **6 job lulus, 2 gagal, 0 dilewati**. Formatting, Clippy, backend dengan PostgreSQL 16, build frontend, Docker Compose dengan build image dan smoke test, serta deteksi runner lulus. Job tes frontend dan QA gagal pada pemeriksaan prasyarat runner. [Automation CI untuk `20341cd`](https://github.com/MochParhand/automation/actions/runs/51205967605).

| Rangkaian | Lulus | Gagal | Dilewati | Catatan |
| --- | ---: | ---: | ---: | --- |
| Rust pada PostgreSQL 16 dan sandbox Docker | 21 | 0 | 0 | Tes workspace meluluskan 20 kasus dan menandai satu kasus sandbox sebagai `ignored` pada lintasan awal. CI membangun `acc-command:local`, lalu menjalankan dan meluluskan kasus tersebut secara terpisah. |
| Smoke test Compose | 2 | 0 | 0 | Health API dengan sesi dan database, serta tugas worker yang meliputi replay, persetujuan, dan baca artefak. |
| Frontend dan suite regresi QA | 0 | 0 | 0 | Kedua job gagal pada prasyarat. Jumlah kasus belum tersedia karena kedua runner belum ada. |

Run pertama menemukan benturan `pgcrypto` pada tes upgrade yang berjalan paralel. Perbaikan lock fixture dan eksekusi Rust dengan `--no-fail-fast` masuk di `20341cd`. Run berikutnya meluluskan seluruh kasus backend. [Run awal](https://github.com/MochParhand/automation/actions/runs/51204639419), [log job backend setelah perbaikan](https://github.com/MochParhand/automation/actions/runs/51205967605/job/158160380759).

## Kontrak yang dipakai frontend

Gunakan prefix `/api/v1` dan token sesi `Authorization: Bearer <token>` dari `/auth/login` atau `/auth/setup`. `GET /health` memerlukan sesi dan mengembalikan `{"status":"ok","db":"connected"}`. Sesi tidak valid menghasilkan `401`. Akses di luar peran menghasilkan `403`. Viewer hanya membaca rute yang diizinkan, member dapat mengirim perintah dan memutuskan task, dan admin dapat mengelola Settings serta pengguna.

| Rute | Perilaku klien |
| --- | --- |
| `POST /divisions/{division_id}/commands` | Kirim `agent_id`, `instruction`, dan opsional `input_payload`. Buat satu `Idempotency-Key` UUID v4 per aksi dan pakai ulang key beserta payload yang sama saat retry. Permintaan pertama dan replay identik menghasilkan `200` dengan `Task.id` yang sama. Key invalid menghasilkan `400 INVALID_IDEMPOTENCY_KEY`. Perubahan isi dengan key sama menghasilkan `409 IDEMPOTENCY_CONFLICT`. Klien lama masih dapat mengirim tanpa jaminan deduplikasi. |
| `GET /divisions/{division_id}/messages` | Baca daftar `Message` dengan `task_id`, `agent_name`, dan `logs`. Respons POST commands dan action adalah `Task` dengan `id`. |
| `POST /tasks/{id}/action` | Kirim `action` (`approve`, `reject`, atau `revise`) dan `feedback` untuk `revise`. Jika ada `output_result.pending_action`, tampilkan `tool`, `target_label`, `summary` dan kirim `proposal_id` yang ditampilkan. Approve proposal mengembalikan `queued`. Setelah pekerja selesai, persetujuan hasil biasa memakai `waiting_approval` tanpa `pending_action`. Untuk `409 STALE_PROPOSAL` atau `409 TASK_STATE_CONFLICT`, segarkan task sebelum keputusan berikutnya. |
| `GET` dan `PUT /settings` | Baca `telegram_bot_token_masked`, `has_telegram_bot_token`, `telegram_chat_id`, dan `notification_webhook_url`. Alias `notify_webhook_url` dan `telegram_bot_token` tersamar masih didukung. Abaikan field token pada PUT jika nilainya tetap, dan kirim `null` hanya saat pengguna menghapusnya. |

Baca body error sekali. Gunakan `error` untuk pesan dan `code` untuk cabang penanganan, serta pertahankan fallback untuk respons lama, teks, dan body kosong. Lihat [Kontrak API Sprint 2](../../../ai/API-CONTRACT.md).

## Kesiapan frontend dan QA

- Frontend bisa dibangun. Implementasi Sprint 2 untuk retry idempoten, pratinjau proposal, dan `scripts.test` di `frontend/package.json` belum tersedia di `origin/sprint2/frontend` (`c5d99c8`). T05, T07, T08 dan bagian interaksi UI dari T06/T10 masih perlu bukti.
- QA dapat memakai PostgreSQL 16 terisolasi, fixture backend, serta stack dan smoke test Compose. `tests/sprint2/run.py` belum tersedia di `origin/sprint2/qa` (`c5d99c8`). Skenario T01–T04, T06 dan T09 punya bukti backend. Eksekusi suite regresi QA dan kelulusan T13 menunggu kedua runner.
