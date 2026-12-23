# Penyiapan akun Content Factory

1. Jalankan PostgreSQL uji, API, dan worker sesuai [panduan repository](../../README.md). Jalankan migrasi dengan memulai API terlebih dahulu. Gunakan database sintetis, `API_TOKEN` pengujian, dan `SECRET_ENCRYPTION_KEY` terpisah.
2. Buat divisi dan agen aktif lewat API yang ada. Provider sintetis dapat memakai alamat loopback. Koneksi provider tersebut tidak dipanggil oleh Content Factory ketika menjalankan workflow mock.
3. Gunakan akun Admin dan `POST /api/v1/content/projects` dengan topik, divisi, agen, serta key UUID v4. Pilih platform pada `targets`. Gunakan `publish_at` atau `publish_local` jika perlu menunda tahap publikasi.
4. Baca hasil dari `GET /api/v1/content/projects/{id}`. Untuk tahap Drive dan publishing, tinjau proposal dan kirim keputusan dengan ID proposal pada endpoint aksi tugas.
5. Untuk tahap koneksi akun Google, ikuti [panduan OAuth](GOOGLE-OAUTH.md). Gunakan credential pribadi hanya dari server yang Anda kendalikan. Siapkan key Gemini dan Pexels, serta akses Google Cloud TTS, sesuai [matriks API](API-REQUIREMENTS.md). Pengujian MVP memakai fixture dan tidak memerlukan credential tersebut.

## Operasi akun Google

| Rute relatif terhadap `/api/v1` | Hasil |
| --- | --- |
| `POST /content/accounts/google/start` | Menerima `provider` bernilai `google_drive` atau `youtube`. Mengembalikan URL persetujuan Google dengan state sementara |
| `GET /content/accounts/google/callback` | Memproses callback Google dan menyimpan koneksi bila scope cukup |
| `GET /content/accounts` | Menampilkan koneksi pemilik sesi, scope, status, kedaluwarsa, dan tujuan yang ditemukan |
| `POST /content/accounts/{id}/test` | Membaca metadata akun/channel Google. Tes ini memerlukan koneksi aktif dan tidak memanggil AI, Drive upload, atau YouTube upload |
| `POST /content/accounts/{id}/refresh` | Memperbarui access token dengan refresh token bila diizinkan |
| `POST /content/accounts/{id}/disconnect` | Menghapus credential lokal dan menandai koneksi terputus. Cabut persetujuan di halaman akun Google bila akses harus dicabut di sisi Google |

Proyek menyimpan referensi akun Drive dan folder tujuan lewat `drive_account_id` dan `drive_folder_id`. Untuk YouTube, tiap elemen `targets` menerima `account_id` dan `channel_id`. Jika menggunakan koneksi yang tersimpan, channel harus termasuk daftar channel yang diperoleh dari akun tersebut. Media dan penerbitan di branch ini tetap memakai tujuan simulasi.

Koneksi Instagram, Facebook, dan TikTok membutuhkan review serta konfigurasi tersendiri sebelum alur OAuth dan transfer live diaktifkan. Simpan client secret, refresh token, API key, dan URI sesi upload di pengelola secret yang sesuai.
