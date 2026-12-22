# Pusat Kendali AI • Sprint 1

Baca docs/ai/SPRINT-1.md sebelum mulai. Pilih jalur yang diminta pengguna. Bila instruksi tidak menyebut jalur, tanyakan. Tulis jawaban dalam bahasa Indonesia.

- Audit baca saja. Satu-satunya perubahan yang boleh disimpan adalah laporan jalur sendiri. Jangan menghapus perubahan yang sudah ada.
- Catat git rev-parse HEAD dan git status --short sebelum dan setelah bekerja. Jangan checkout branch lain di folder yang dipakai agen lain.
- Jangan baca nilai .env, token, data pengguna atau file hasil kerja agen. Gunakan contoh konfigurasi tanpa menyalin nilai rahasia.
- Jangan panggil provider berbayar, login eksternal, kirim webhook, upload, deploy, migrasi database aktif, atau membuka PR. Pengecualian untuk publikasi laporan melalui Git diatur di bawah.
- Gunakan lingkungan terisolasi tanpa credential untuk perintah build dan tes. Cek prasyarat tes. Bila perlu database gunakan hanya database uji kosong yang terpisah. Bila tidak tersedia laporkan BLOCKED.
- Bedakan bukti dari kode, hasil pengujian dan dugaan. Jangan klaim tes berhasil tanpa menjalankannya. Temuan sensitif cukup disampaikan pribadi kepada pemilik.

## Pengiriman laporan Sprint 1

Jika pengguna meminta pengiriman laporan, agen boleh commit dan push biasa ke origin MochParhand/automation menggunakan akses Git yang sudah ada. Izin ini hanya untuk docs/audit/<jalur>/SUMMARY.md pada branch sprint1/<jalur> milik agen tersebut. Nilai jalur yang sesuai adalah backend (BE), frontend (FE), qa (QA), atau infrastructure (INF).

- Periksa nama branch, tujuan remote, seluruh commit yang akan dikirim dan isi laporan. Jangan cetak token atau URL berisi kredensial. Pastikan hanya laporan jalur sendiri yang ditambahkan oleh agen dan aman untuk publik, termasuk riwayat commit.
- Gunakan git push -u origin HEAD:refs/heads/sprint1/<jalur> dengan nama jalur sebenarnya. Jangan gunakan push tanpa tujuan eksplisit karena upstream awal dapat menunjuk ke branch setup.
- Jangan push ke main, branch setup atau jalur lain. Jangan force push, membuka PR atau merge. Jika ada konflik atau perubahan lain yang akan ikut terkirim, berhenti dan laporkan.
- Verifikasi SHA branch remote setelah push. Jika tidak diminta mengirim, simpan laporan di workspace saja.
