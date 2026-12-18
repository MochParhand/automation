# Pusat Kendali AI • Sprint 1

Baca docs/ai/SPRINT-1.md sebelum mulai. Pilih jalur yang diminta pengguna. Bila instruksi tidak menyebut jalur, tanyakan. Tulis jawaban dalam bahasa Indonesia.

- Audit baca saja. Satu-satunya perubahan yang boleh disimpan adalah laporan jalur sendiri. Jangan menghapus perubahan yang sudah ada.
- Catat git rev-parse HEAD dan git status --short sebelum dan setelah bekerja. Jangan checkout branch lain di folder yang dipakai agen lain.
- Jangan baca nilai .env, token, data pengguna atau file hasil kerja agen. Gunakan contoh konfigurasi tanpa menyalin nilai rahasia.
- Jangan panggil provider berbayar, login eksternal, kirim webhook, upload, deploy, migrasi database aktif, push atau membuka PR.
- Gunakan lingkungan terisolasi tanpa credential untuk perintah build dan tes. Cek prasyarat tes. Bila perlu database gunakan hanya database uji kosong yang terpisah. Bila tidak tersedia laporkan BLOCKED.
- Bedakan bukti dari kode, hasil pengujian dan dugaan. Jangan klaim tes berhasil tanpa menjalankannya. Temuan sensitif cukup disampaikan pribadi kepada pemilik.
