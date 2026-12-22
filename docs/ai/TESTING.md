# Pengujian dan serah terima

Jalankan hanya pemeriksaan relevan pada branch masing-masing. Ulangi rangkaian lengkap pada integrasi lokal atau CI gabungan. Gunakan data sintetis, provider tiruan loopback dan database uji sementara terpisah. Jangan membaca .env asli, memanggil API berbayar, mengirim notifikasi nyata, mengunggah konten atau menjalankan migrasi pada database aktif.

## Perintah dari root repository

- BE dalam backend/ jalankan `cargo check --workspace --locked -j 1`, lalu `cargo test --workspace --locked -j 1`. Jalankan juga `cargo fmt --all -- --check` dan `cargo clippy --workspace --all-targets --locked`. Uji migrasi pada DB uji baru dan upgrade data uji lama. Gunakan satu job di laptop.
- FE dalam frontend/ jalankan `npm ci` di checkout bersih, `npm run build` dan setelah S2-10 tersedia `npm test` sekali tanpa watch. Periksa draf dan tombol persetujuan pada viewport 360×800 serta desktop. Catat bila interaksi belum diuji.
- QA menyediakan `python3 tests/sprint2/run.py` dari root. Runner menolak DB nonlokal atau nama tanpa akhiran _test, memerlukan TEST_DATABASE_URL dan binary backend hasil `cargo build --workspace --locked` dari backend/. Gunakan port uji bebas, timeout, teardown dan assertion perilaku. Tampilkan jumlah lulus/gagal. Kegagalan prasyarat atau nol skenario harus menghasilkan kode keluar nonzero.
- INF jalankan `docker compose config --quiet` pada lingkungan tanpa secret. Pastikan port uji bebas. Gunakan project Compose khusus uji, jangan hapus volume milik pengguna. Verifikasi health API di /api/v1/health memuat status ok dan db connected. Di CI gabungan sediakan TEST_DATABASE_URL terisolasi untuk QA dan pisahkan proses smoke test dari runner.
- Di branch INF, jalur baru yang belum membawa runner dari branch lain harus terlihat sebagai belum terverifikasi. Pertahankan pemeriksaan CI lama. Jangan pakai continue-on-error untuk menyembunyikan kegagalan. Wajibkan kedua runner di integrasi sebelum menyatakan T13 PASS.

## Sesi pengujian

Gunakan checkout tanpa .env asli. Buat API_TOKEN dan SECRET_ENCRYPTION_KEY (32 byte acak dalam format hex) khusus proses pengujian. Pastikan SELECT 1 dan current_database() sesuai target sebelum API menjalankan migrasi. Pada basis data kosong, tunggu GET /api/v1/auth/setup, buat admin sintetis lewat POST ke rute itu dan gunakan token sesi dalam memori untuk health. Untuk pengulangan pada data uji yang sama, gunakan login. Jangan mencetak token atau respons autentikasi. Hentikan hanya proses uji. Jangan hapus database atau volume.

## Bukti minimal

Catat jalur, branch, SHA awal, perubahan, ID kriteria, perintah, exit code, jumlah tes, hasil aktual, hal yang terblokir, serta satu risiko tersisa. Catat SHA akhir sesudah commit di jawaban agen. Jangan sertakan output mentah yang memuat rahasia. Jika push diizinkan, pastikan SHA remote sama dan tautkan hasil CI. Build tanpa interaksi browser tidak membuktikan perilaku UI.
