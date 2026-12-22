# Kriteria penerimaan Sprint 2

Semua skenario di bawah belum diuji pada implementasi baru. Catat PASS, FAIL atau BLOCKED per ID. Status BLOCKED mencantumkan prasyarat yang hilang.

| ID | Skenario | Bukti kelulusan minimum |
|---|---|---|
| T01 | Tool tiruan dan dua keputusan paralel | Nol panggilan sebelum approve, setelah reject atau pada proposal kedaluwarsa. Revise tidak menjalankan snapshot lama. Dua approve bersamaan memberi satu 200, satu 409, satu panggilan untuk parameter yang dilihat. Tidak ada child sebelum hasil akhir disetujui. |
| T02 | Dua worker, provider lambat dan crash terkontrol | Simulasikan sedikitnya dua periode lease dengan clock uji. Heartbeat mempertahankan satu pemilik, satu panggilan normal, satu catatan biaya dan satu penyelesaian. Pengganti memulihkan pekerjaan aman saat heartbeat hilang. Pemilik lama tidak dapat menulis hasil. Efek eksternal yang tidak pasti tidak dikirim ulang. |
| T03 | Dua POST paralel, respons hilang, replay | Key dan isi sama memberi ID sama dan satu baris. Isi berbeda memberi 409. Key baru dengan isi sama membuat ID baru. Uji key invalid, klien lama dan dua divisi. |
| T04 | Teks Unicode | Teks Indonesia, Arab, emoji dan baris baru tetap sama di hasil, log yang diizinkan dan input agen berikut. Perlakuan karakter tidak didukung terdokumentasi. |
| T05 | Klik ganda dan koneksi gagal | Satu permintaan per aksi aktif. Draf perintah, formulir dan feedback tetap ada setelah gagal. Lock dilepas setelah error. Aksi task lain tetap berfungsi. |
| T06 | Notifikasi dan kontrak data | Admin membaca kedua alias webhook dan token tersamar. PUT tiap alias secara terpisah menghasilkan nilai sama saat dibaca ulang. PUT tanpa perubahan token tidak menimpa token. Mock dan API memakai field sama. Bedakan Task.id dan Message.task_id. |
| T07 | 400 JSON, 422 teks, respons kosong, refresh gagal | Pesan dan status tampil, draf aman. Refresh gagal setelah mutasi berhasil tidak memicu kirim ulang. |
| T08 | Polling dan ganti sumber | Tiga polling task terminal tanpa perubahan hanya mengambil artefak sekali. Revisi memuat ulang. Respons lama tidak menimpa data divisi, mode atau API baru. |
| T09 | Sesi dan RBAC (QA S2-09) | Health tanpa sesi 401, dengan sesi 200. Viewer ditolak 403 pada mutasi tugas, member boleh mengirim tetapi ditolak pada Settings, admin boleh mengakses Settings. |
| T10 | Regresi main (BE, FE, QA) | Kunci provider sintetis tersimpan terenkripsi dan tidak muncul di respons. Admin membuka aktivitas, anggaran dan knowledge dengan data uji. Dashboard tiga kolom di desktop dan navigasi seluler tetap berfungsi. |
| T11 | PostgreSQL dev | Port 5432 hanya di loopback atau jaringan internal. Restart mempertahankan baris uji dan health check lulus. |
| T12 | Lingkungan lokal | Compose tervalidasi, health dengan sesi mengembalikan status ok dan db connected, langkah startup dan rollback terdokumentasi, API dapat membaca artefak uji yang dibuat worker. Laporkan kendala runtime Linux secara eksplisit. |
| T13 | CI gabungan | Build FE, tes FE, Rust, DB health dan runner regresi benar-benar berjalan dengan provider tiruan. Kegagalan tes menyebabkan status gagal. Laporkan jumlah tes, jangan menyamakan nol tes dengan cakupan. |

Sebelum mengakhiri sprint, laporkan kasus tertunda serta bukti untuk setiap ID. Jangan membuka akses publik berdasarkan hasil CI saja.
