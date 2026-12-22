# Kontrak target Sprint 2

Semua rute relatif terhadap /api/v1. Ketetapan berikut untuk pengembangan bersama dan tes tiruan. Pertahankan rute lama. Perubahan yang membutuhkan migrasi harus aditif dan teruji pada database kosong serta data uji versi sebelumnya.

## Perilaku yang sudah ada di main 1d713f5

GET /auth/setup memeriksa needs_setup. POST /auth/setup memakai token penyiapan, email dan password untuk admin pertama. POST /auth/login menerima email dan password. Gunakan token sesi hasil autentikasi sebagai Bearer untuk rute terlindungi, termasuk GET /health. Tanpa sesi valid hasilnya 401. Hak tidak cukup menghasilkan 403. Admin mengelola Settings dan pengguna. Member dapat mengirim perintah dan keputusan. Viewer hanya membaca rute yang diizinkan serta dapat logout. Pertahankan pemeriksaan akses sebelum replay atau perubahan status.

Pertahankan /activity, /divisions/{id}/budget, /agents/{id}/intelligence dan /knowledge/{id}. Jangan memasukkan kunci provider dalam fixture. Header idempotensi, proposal dan kode error di bawah adalah target sprint.

## Kirim perintah

POST /divisions/{division_id}/commands menerima JSON dengan agent_id (UUID), instruction (teks tidak kosong) dan input_payload (objek, default {}). Header baru Idempotency-Key berisi UUID v4 yang dibuat sekali per niat kirim. UI menyimpan key untuk retry saat timeout, termasuk jika respons hilang. Aksi baru atau edit isi memakai key baru. Jangan buat key di setiap percobaan transport.

- Tetap dukung klien lama tanpa header selama transisi. Untuk jalur ini tidak ada jaminan deduplikasi. Header yang dikirim tetapi tidak valid menghasilkan 400. Izinkan header baru pada preflight untuk origin UI yang diizinkan.
- Dalam satu divisi, simpan key, representasi payload dan task secara atomik dengan constraint unik. Bandingkan agent_id, instruction dan input_payload secara semantik, tanpa memperhitungkan urutan properti objek. Jangan memakai memori satu proses untuk deduplikasi.
- Pertama dan replay identik menghasilkan HTTP 200 dan objek Task dengan id yang sama, termasuk saat permintaan paralel. Tidak membuat task, log awal atau biaya tambahan. Isi berbeda dengan key yang sudah dipakai menghasilkan 409 dengan code IDEMPOTENCY_CONFLICT.
- GET /divisions/{division_id}/messages mengembalikan daftar Message dengan task_id, agent_name dan logs. POST commands dan POST actions mengembalikan Task dengan id. Jangan mengharapkan field khusus Message pada Task.

## Persetujuan

Pertahankan waiting_approval. Saat status ini muncul, bedakan persetujuan hasil biasa dari persetujuan aksi melalui output_result.pending_action. Bila ada, tampilkan contoh bentuk publik berikut.

```json
{
  "pending_action": {
    "proposal_id": "902ab0a2-eabe-42b8-bce1-aa170fe68492",
    "tool": "webhook_post",
    "target_label": "Penerima uji",
    "summary": "Kirim ringkasan pesanan uji"
  }
}
```

- Server menyimpan snapshot parameter yang tepat beserta revisi dan referensi artefak immutable. Setiap perubahan menghasilkan proposal_id baru. Jangan bocorkan credential ke respons, prompt atau log. Bila pratinjau tidak cukup untuk menilai aksi, blokir eksekusinya.
- POST /tasks/{id}/action menerima action bernilai approve, reject atau revise. Feedback wajib untuk revise. Sertakan proposal_id untuk setiap keputusan atas aksi tertunda. Keputusan atas hasil biasa tanpa proposal tetap kompatibel. Pada proposal yang ada, ID hilang, kedaluwarsa atau tidak cocok menghasilkan 409 STALE_PROPOSAL. Status tidak sesuai menghasilkan 409 TASK_STATE_CONFLICT. FE memuat ulang tanpa mengirim persetujuan ulang otomatis.
- Approve proposal mengantrekan eksekusi snapshot tepat satu kali secara atomik dan mengembalikan Task berstatus queued. Tolak menjadi rejected. Revisi membatalkan proposal dan mengantrekan perencanaan baru. Persetujuan proposal tidak memicu next_agent_id. Setelah eksekusi sukses, tampilkan hasil biasa dalam waiting_approval tanpa proposal. Hanya approve hasil akhir yang boleh membuat satu tugas lanjutan.
- Kendalikan tool di sisi server sebelum pemanggilan. Upload, webhook dan perintah yang mengubah lingkungan memerlukan keputusan. Tool tak dikenal ditolak. Keputusan model tidak boleh menggantikan persetujuan pengguna. Jika hasil eksternal setelah crash tidak pasti, hentikan retry otomatis dan minta rekonsiliasi. Jangan menjanjikan exactly-once dari layanan yang tidak mendukungnya.

## Pengaturan dan error

GET dan PUT /settings mengembalikan telegram_bot_token_masked dan telegram_bot_token (keduanya tersamar atau null), has_telegram_bot_token, telegram_chat_id serta notification_webhook_url dan alias notify_webhook_url. FE membaca telegram_bot_token_masked dan notification_webhook_url. PUT hanya mengirim perubahan telegram_bot_token, telegram_chat_id atau notification_webhook_url. Backend juga menerima notify_webhook_url. Gunakan satu nama per nilai. Hilangkan token yang tidak berubah dan jangan kirim mask. Null hanya untuk hapus eksplisit. Mode demo memakai nama field yang sama.

Error target berbentuk {"error":"Pesan aman","code":"KODE_STABIL"}. Pertahankan status HTTP. FE membaca body sekali dan tetap menerima JSON lama, teks atau body kosong. Jangan menampilkan detail internal atau mengulang mutasi secara diam-diam.
