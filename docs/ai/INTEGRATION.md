# Serah terima integrasi Sprint 2 · 22 Desember 2026

Basis bersama b7f95f5. Main 1d713f5 membawa 45 perubahan file, termasuk autentikasi dan RBAC, enkripsi kunci provider, Operations, Intelligence, Docker, dashboard tiga kolom dan Settings. Setup c5d99c8 menambahkan sembilan file koordinasi dan CI. Merge bersih. Seluruh file aplikasi, migrasi dan konfigurasi runtime sama dengan main.

Keempat jalur sprint2/* menunjuk c5d99c8 saat audit. Setiap sprint1/* hanya menambah satu laporan terhadap leluhur bersama dengan setup Sprint 2. [Tautan permanen laporan](SPRINT-2.md) mempertahankan sumber bukti. Gunakan [papan tugas](TASK-BOARD.md) untuk sinkronisasi dan pemilik file.

## Penyesuaian

- Health dilindungi sesi. CI membuat admin sintetis, memastikan 401 tanpa sesi lalu memeriksa status dan koneksi DB dengan sesi. Workflow juga berjalan pada integration/sprint-2.
- S2-06 menguji alias Settings yang sudah didukung. Respons commands dan action tetap bertipe Task. Klien masih memakai ChatMessageTask dan unknown.
- S2-12 memvalidasi stack yang tersedia. Port PostgreSQL di main masih dipublikasikan tanpa IP host. Pertahankan S2-11.
- Bukti Sprint 1 tentang efek ganda perlu direproduksi dengan autentikasi pada basis baru. Jangan menganggap fitur target atau keamanan produksi sudah terverifikasi.

## Validasi lokal pada Windows

| Pemeriksaan | Hasil | Bukti |
|---|---|---|
| cargo check --workspace --locked | PASS | 0 |
| cargo test --workspace --locked | PASS | 11 lulus, 0 gagal, 1 diabaikan karena memerlukan image acc-command:local |
| cargo fmt --all -- --check | FAIL | 1, perbedaan format di 9 file Rust |
| cargo clippy --workspace --all-targets --locked | FAIL | 101, unused_io_amount pada tes backend/crates/shared/src/llm.rs baris 592 |
| npm ci --no-audit --no-fund | PASS | 0, 364 paket |
| npm run build | PASS | 0 setelah mengulang di luar sandbox, PWA dihasilkan |
| docker compose config --quiet | PASS | 0, Compose v2.33.1 dengan .env kosong |
| PostgreSQL 17 | PASS | SELECT 1 pada automation_test di cluster loopback terpisah |
| Core API | PASS | 6 migrasi, anonim 401, sesi 200 dengan status ok dan db connected. Skrip Python CI lulus pada automation_ci_test terpisah |

Cluster dan API uji dihentikan. Database dipertahankan. Belum ada bukti eksekusi penuh GitHub Actions, runtime Compose, interaksi UI atau runner gabungan T13. Tahap A dapat dimulai setelah sinkronisasi. BE menangani kedua kegagalan pemeriksaan Rust.
