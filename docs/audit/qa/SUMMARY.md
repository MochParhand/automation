# QA Sprint 1 — Audit reliabilitas dan kontrak API

**Status pekerjaan — audit selesai, dua temuan P1 masih terbuka.** Tunda penggunaan beberapa worker untuk tugas dengan efek samping sampai QA-01 dan QA-02 lulus uji penerimaan.

## Cakupan dan asal bukti

- Jalur QA di `sprint1/qa`. Pengujian dilakukan pada `b7f95f5bed422ec9322e08c82f9f4018389b12f7` dengan status Git awal bersih. Basis publikasi `setup/ai-sprint-1` di `d90b7bf1ecbba299f027600d3d8477e45d694a82`. Git diff menunjukkan isi backend dan frontend identik. Hasil di bawah berasal dari audit awal.
- Selesai — tes Rust, build kedua aplikasi, pemeriksaan kontrak API, simulasi dua worker, pemulihan setelah proses berhenti, persetujuan paralel dan penanganan kegagalan provider. Saat penyiapan commit, satu-satunya perubahan adalah laporan QA ini.
- Belum selesai — perbaikan dan pengujian ulang bug, uji browser, revisi dan penolakan melalui UI, beban jangka panjang, fallback dengan provider kedua serta dua scheduler bersamaan. Tidak ada pengujian layanan eksternal.
- Lingkungan — Cargo 1.100.1, Node.js 24.22.3, npm 11.19.1. PostgreSQL 16.16 sementara dan terisolasi, tiga migrasi berhasil. Provider tiruan lokal tanpa tool. Database uji sudah dibersihkan.

## Hasil pengujian aktual

| Direktori dan perintah | Exit code | Bukti |
|---|---:|---|
| backend · `cargo test --workspace --locked --offline` | 0 | 10 lulus, 0 gagal, 0 diabaikan. shared 5, worker 4, scheduler 1, core-api 0 |
| backend · `cargo build --locked --offline --workspace` | 0 | Binary API dan worker digunakan untuk integrasi |
| frontend · `npm test` | 1 | Missing script "test". Tidak ada tes frontend yang berjalan |
| frontend · `npm run build` | 0 | TypeScript dan Vite berhasil, PWA menyimpan 7 entri |
| Akar repo · `python3 ../work/check.py` | 0 | Skenario HTTP, SQL, persetujuan dan dua worker selesai. Dua cacat P1 teramati |
| Akar repo · `python3 ../work/crash.py` | 0 | Pemeriksaan status dan jumlah panggilan sebelum dan sesudah pemulihan lulus |

Dua skrip Python bersifat sementara di luar repo. Exit code 0 pada skrip observasi menunjukkan proses selesai. Hasil perilaku dinilai dari respons, log dan data uji. Build frontend tidak memeriksa interaksi UI.

## Bukti alur API

Rute relatif terhadap `/api/v1`. Nomor baris mengacu pada `backend/crates/core-api/src/main.rs`. Field minimum mengacu pada `backend/crates/shared/src/models.rs:197–208`.

| Langkah | Method dan path | Payload minimum | Harapan dan hasil aktual | Baris |
|---|---|---|---|---|
| Koneksi | GET /health | — | 200, status ok dan DB connected sesuai harapan | 126–129 |
| Kirim | POST /divisions/{id}/commands | agent_id, instruction | 200, task baru dengan id. Pengujian menyertakan input_payload kosong | 502–520 |
| Pantau | GET /divisions/{id}/messages | — | 200, daftar dengan task_id, agent_name dan logs | 468–500 |
| Setujui | POST /tasks/{id}/action | action bernilai approve | Dua permintaan paralel pada satu task waiting_approval menghasilkan 200 dan 409, tepat satu anak sesuai harapan | 523–583 |

Saat satu provider tiruan merespons 503, status menjadi failed dalam pengamatan empat detik. Pemeriksaan kode worker menunjukkan status failed tidak diambil kembali secara otomatis. Untuk jadwal, indeks unik per agen dan waktu serta ON CONFLICT DO NOTHING terlihat di migrasi awal dan worker baris 376. Efektivitasnya saat konkurensi belum diuji.

## Temuan dan kriteria penerimaan

**P0** — Tidak ada insiden kritis teramati dalam cakupan uji. **P1** — Dua risiko tindakan ganda terkonfirmasi. **P2** — Satu kelompok masalah kontrak API dan kesenjangan otomasi. **P3** — Tidak ada temuan minor terpisah yang dicatat.

### QA-01 · P1 · Eksekusi ganda saat pemulihan

Dalam simulasi usia task aktif yang dipercepat, satu task menghasilkan dua klaim, dua panggilan provider tiruan dan dua log penyelesaian. Hanya satu hasil akhir tersimpan dalam waiting_approval. Efek samping eksternal ganda masih berupa risiko. Pada uji crash terpisah, worker dihentikan dengan SIGKILL (returncode -9). Worker pengganti membiarkan task baru tetap running, lalu memulihkannya setelah simulasi kedaluwarsa. Jumlah panggilan berubah dari satu menjadi dua.

- Bukti kode — `backend/crates/worker/src/main.rs:75–92,118–130,350–360`. Kepemilikan eksekusi belum diverifikasi saat finalisasi.
- Rekomendasi backend — perbarui masa klaim selama proses aktif, validasi pemilik saat menyimpan hasil, dan deduplikasi efek samping lintas percobaan.
- Kriteria lulus — dua worker dengan provider lambat menghasilkan satu panggilan dan satu log penyelesaian untuk task aktif. Setelah crash, pengganti dapat menyelesaikan task tanpa menggandakan efek samping. Hasil dari pemilik lama ditolak.

### QA-02 · P1 · Pengiriman ulang membuat dua task

Dua POST commands identik menghasilkan dua respons 200 dengan ID berbeda. Kedua task tersebut tidak dieksekusi dalam skenario ini. Retry setelah respons hilang berisiko menggandakan pekerjaan. Lihat core-api baris 502–520.

- Rekomendasi backend dan frontend — sepakati kunci idempotensi per aksi pengguna dan simpan secara atomik di server.
- Kriteria lulus — permintaan berulang atau paralel dengan kunci dan isi sama menghasilkan satu ID. Isi berbeda dengan kunci sama ditolak. Aksi baru dengan kunci baru tetap diterima.

### QA-03 · P2 · Tipe respons dan format error tidak konsisten

Frontend mendeklarasikan respons commands sebagai ChatMessageTask meski field task_id, agent_name dan logs hanya tersedia pada messages. Pemanggil saat ini mengabaikan hasil langsung. Instruksi kosong menghasilkan 400 JSON, field wajib hilang menghasilkan 422 teks, dan UUID tidak valid menghasilkan 400 teks. Pembacaan body dua kali berisiko menghilangkan pesan. Dampak di browser belum diuji.

- Bukti kode — `frontend/src/lib/api.ts:54–64,127–134` dan `frontend/src/App.tsx:274`.
- Rekomendasi dan kriteria lulus — pisahkan tipe kedua respons, seragamkan format error dan baca body sekali. Tes kontrak harus memvalidasi kedua bentuk sukses dan memastikan pesan ketiga kasus invalid tampil di UI dengan status yang sesuai.

## Kendala, dependensi dan langkah berikutnya

Skrip tes frontend belum tersedia dan core-api menjalankan nol unit test. QA memerlukan runner frontend serta PostgreSQL terisolasi dan provider tiruan di CI untuk regresi. Backend dan frontend perlu menyepakati kontrak retry sebelum pengujian ulang. Project Architect perlu menetapkan kebijakan untuk 503 sementara agar retry dibatasi dan aman.

**Langkah terkecil berikutnya** — tambahkan tes regresi dua worker untuk QA-01 yang gagal bila satu task aktif menghasilkan lebih dari satu penyelesaian. Pertahankan uji crash dan persetujuan paralel sebagai kontrol.
