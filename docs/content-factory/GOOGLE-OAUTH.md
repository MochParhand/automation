# OAuth Google untuk Drive dan YouTube

1. Di [Google Cloud Console](https://console.cloud.google.com/), aktifkan Drive API dan/atau YouTube Data API v3. Buat OAuth client bertipe Web application. Tambahkan pemilik akun pribadi ke test users pada consent screen jika aplikasi masih dalam tahap pengujian.
2. Daftarkan callback persis seperti `CONTENT_GOOGLE_REDIRECT_URI`. Contoh lokal adalah `http://localhost:3001/api/v1/content/accounts/google/callback`. Gunakan HTTPS pada lingkungan publik. Daftarkan URL backend, termasuk prefix proxy yang berlaku, dengan path callback yang sama.
3. Isi `CONTENT_GOOGLE_CLIENT_ID`, `CONTENT_GOOGLE_CLIENT_SECRET`, `CONTENT_GOOGLE_REDIRECT_URI`, dan `SECRET_ENCRYPTION_KEY` di lingkungan proses server. Set `CONTENT_GOOGLE_OAUTH_ENABLED=true` saat siap menyambungkan akun. Worker dapat tetap memakai konfigurasi mock.
4. Sebagai Admin, panggil `POST /api/v1/content/accounts/google/start` dengan `{"provider":"google_drive"}` atau `{"provider":"youtube"}`. Buka URL yang dikembalikan di browser, pilih akun yang benar, dan setujui izin. Untuk YouTube dengan beberapa identitas channel, pilih identitas channel yang dimaksud dalam consent Google.
5. Periksa `GET /api/v1/content/accounts`. Gunakan endpoint `test` untuk memeriksa metadata yang dapat diakses. Saat token kedaluwarsa, gunakan `refresh`. Ulangi persetujuan jika refresh token ditolak atau scope berubah.

| Koneksi | Izin yang diminta | Penggunaan |
| --- | --- | --- |
| Drive | `https://www.googleapis.com/auth/drive.file` | Metadata dan file yang dibuat aplikasi atau diberikan akses secara eksplisit, termasuk folder milik pengguna. Akses seluruh Drive tidak diminta. [Izin Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) |
| YouTube | `https://www.googleapis.com/auth/youtube.readonly` dan `https://www.googleapis.com/auth/youtube.upload` | Daftar channel akun dan fondasi upload video. [Daftar channel](https://developers.google.com/youtube/v3/docs/channels/list), [upload](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert) |

State dan verifier PKCE terikat ke Admin yang memulai koneksi. State berlaku sepuluh menit dan dikonsumsi sekali. API meminta akses offline dan menyimpan token dengan enkripsi yang sudah dipakai Sprint 2. Respons hanya berisi ID akun, scope, status, kedaluwarsa, dan tujuan. Tetapkan access log proxy agar query callback dan URL sesi unggah tidak tercatat. Pengaturan token uji dan verifikasi aplikasi mengikuti jenis consent screen serta scope yang diminta. [Alur OAuth untuk aplikasi server](https://developers.google.com/identity/protocols/oauth2/web-server).
