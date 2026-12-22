# Pusat Kendali AI · Sprint 2

Untuk tugas Sprint 2, gunakan aturan di bagian ini. Bagian arsip Sprint 1 hanya berlaku bila pengguna meminta audit Sprint 1. Gunakan bahasa Indonesia.

1. Pastikan repo MochParhand/automation, cek git status --short --branch dan git rev-parse HEAD. Cocokkan jalur dengan docs/ai/TASK-BOARD.md. Jika branch salah atau ada pekerjaan lain yang bersinggungan, jangan menimpa atau memindahkan pekerjaan itu.
2. Baca docs/ai/SPRINT-2.md, docs/ai/API-CONTRACT.md, kriteria dan tes terkait di docs/ai/ACCEPTANCE-CRITERIA.md serta docs/ai/TESTING.md. Jangan mengulang audit umum.
3. Pada sprint2/backend, sprint2/frontend, sprint2/qa atau sprint2/infrastructure implementasikan hanya tugas jalur sendiri. Basis koordinasi adalah integration/sprint-2. Sinkronkan sesuai TASK-BOARD.md sebelum implementasi. Hormati batas tulis di papan tugas. Jika alat cloud memakai detached HEAD, pastikan basis cocok dengan branch tujuan dan gunakan checkout terisolasi. Jangan menukar branch di workspace agen lain.
4. Gunakan data uji dan layanan tiruan. Jangan membaca secret asli, memanggil API berbayar, mengunggah konten, memigrasi data aktif, mengubah produksi atau menerbitkan detail sensitif. Pertahankan perubahan pengguna dan riwayat Git.
5. Jalankan tes relevan. Tulis ringkasan singkat sesuai TESTING.md. Bedakan implementasi, hasil tes dan hal yang masih terblokir. Jangan memalsukan hasil integrasi dari tes lokal.
6. Jika diminta commit dan push, periksa diff, stage hanya file jalur sendiri, periksa isi staging dan riwayat yang akan terkirim. Gunakan akses yang tersedia ke origin MochParhand/automation dan push biasa HEAD ke refs/heads/sprint2/<jalur> yang cocok. Verifikasi SHA remote. Jangan force push, push ke main/setup, membuka PR, merge atau deploy tanpa arahan pemilik. Jika akses tulis tidak tersedia, berikan patch dan status lokal. Jika tidak diminta mengirim, biarkan perubahan lokal.

---

## Arsip · hanya untuk tugas Sprint 1

### Pusat Kendali AI • Sprint 1

Baca docs/ai/SPRINT-1.md sebelum mulai. Pilih jalur yang diminta pengguna. Bila instruksi tidak menyebut jalur, tanyakan. Tulis jawaban dalam bahasa Indonesia.

- Audit baca saja. Satu-satunya perubahan yang boleh disimpan adalah laporan jalur sendiri. Jangan menghapus perubahan yang sudah ada.
- Catat git rev-parse HEAD dan git status --short sebelum dan setelah bekerja. Jangan checkout branch lain di folder yang dipakai agen lain.
- Jangan baca nilai .env, token, data pengguna atau file hasil kerja agen. Gunakan contoh konfigurasi tanpa menyalin nilai rahasia.
- Jangan panggil provider berbayar, login eksternal, kirim webhook, upload, deploy, migrasi database aktif, atau membuka PR. Pengecualian untuk publikasi laporan melalui Git diatur di bawah.
- Gunakan lingkungan terisolasi tanpa credential untuk perintah build dan tes. Cek prasyarat tes. Bila perlu database gunakan hanya database uji kosong yang terpisah. Bila tidak tersedia laporkan BLOCKED.
- Bedakan bukti dari kode, hasil pengujian dan dugaan. Jangan klaim tes berhasil tanpa menjalankannya. Temuan sensitif cukup disampaikan pribadi kepada pemilik.

### Pengiriman laporan Sprint 1

Jika pengguna meminta pengiriman laporan, agen boleh commit dan push biasa ke origin MochParhand/automation menggunakan akses Git yang sudah ada. Izin ini hanya untuk docs/audit/<jalur>/SUMMARY.md pada branch sprint1/<jalur> milik agen tersebut. Nilai jalur yang sesuai adalah backend (BE), frontend (FE), qa (QA), atau infrastructure (INF).

- Periksa nama branch, tujuan remote, seluruh commit yang akan dikirim dan isi laporan. Jangan cetak token atau URL berisi kredensial. Pastikan hanya laporan jalur sendiri yang ditambahkan oleh agen dan aman untuk publik, termasuk riwayat commit.
- Gunakan git push -u origin HEAD:refs/heads/sprint1/<jalur> dengan nama jalur sebenarnya. Jangan gunakan push tanpa tujuan eksplisit karena upstream awal dapat menunjuk ke branch setup.
- Jangan push ke main, branch setup atau jalur lain. Jangan force push, membuka PR atau merge. Jika ada konflik atau perubahan lain yang akan ikut terkirim, berhenti dan laporkan.
- Verifikasi SHA branch remote setelah push. Jika tidak diminta mengirim, simpan laporan di workspace saja.
