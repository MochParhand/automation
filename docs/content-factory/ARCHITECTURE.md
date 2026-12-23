# Arsitektur Content Factory

Content Factory menjalankan setiap tahap sebagai satu tugas pada antrean PostgreSQL yang diproses worker yang sudah ada. Implementasi ini memakai autentikasi dan RBAC Admin yang berlaku untuk rute konfigurasi baru. Keputusan terhadap tugas tetap memakai `POST /api/v1/tasks/{id}/action` beserta `proposal_id`. Admin dan Member mengikuti izin keputusan tugas yang sudah ada.

## Alur dan penyimpanan

| Tahap | Input | Hasil MVP |
| --- | --- | --- |
| Research | Topik proyek | Temuan dan sumber sintetis |
| Content Planner | Riset | Tujuan, audiens, dan urutan segmen |
| Script Writer | Rencana | Naskah per segmen |
| Storyboard | Naskah | Timeline vertikal dan referensi segmen |
| Visual Asset | Storyboard | Metadata visual sintetis lokal |
| Voice Over | Rencana produksi | WAV lokal berisi audio hening untuk fixture |
| Content Assembly | Storyboard, visual, audio | Timeline dan referensi aset |
| Video Editor | Timeline dan audio | MP4 vertikal lokal dari FFmpeg |
| Quality Control | MP4 | Format, ukuran frame, audio, durasi, dan digest melalui FFprobe |
| Google Drive Storage | Render yang lulus pemeriksaan | Proposal folder dan tanda terima simulasi sesudah persetujuan |
| Social Media Publisher | Render, metadata, tujuan, dan jadwal | Proposal terjadwal dan tanda terima simulasi per platform |

- `content_projects` menyimpan topik, konfigurasi editorial, jadwal, dan batas biaya simulasi. `content_steps` mengaitkan proyek dan urutan tahap dengan `tasks`. Sumber riset, naskah, storyboard, aset, hasil render, dan laporan QC disimpan sebagai hasil terstruktur tugas terkait. File media berada di workspace tugas.
- Worker memakai lease, heartbeat, claim token, serta lock tugas yang sudah dipakai Sprint 2. Transaksi penyelesaian menyimpan hasil dan memicu pembuatan tepat satu tahap berikutnya. Reject dan cancel menghentikan kelanjutan proyek. Cancel membatalkan proposal yang masih menunggu atau baru disetujui, mencabut claim token, dan mempertahankan riwayat.
- Tahap lokal memakai timeout 40 detik dan paling banyak tiga klaim per rangkaian percobaan. Jeda retry adalah 3 atau 10 detik. Operator dapat mengantrekan kembali tahap yang gagal setelah penyebabnya ditangani. Artifact memakai nama per claim agar worker lama tidak menimpa hasil aktif. Tahap eksternal simulasi menyimpan tanda terima dan hasil persetujuan dalam transaksi yang sama.
- Biaya mock diukur dalam mikro-USD dan ditandai sebagai simulasi. Enam tahap pertama masing-masing memakai estimasi 1.000 mikro-USD. Soft limit divisi tetap memakai aturan pemilihan antrean Sprint 2. Penggunaan layanan nyata dan rekonsiliasi tagihan tidak masuk jalur worker MVP.
- `content_deliveries` memakai kunci unik proyek, platform, tujuan, dan mode. Kolom sesi terenkripsi dan offset disediakan untuk kelanjutan transport. `content_connected_accounts` mengikat koneksi ke pengguna. `content_oauth_states` menyimpan state satu kali dan verifier PKCE terenkripsi.

## API proyek

| Rute relatif terhadap `/api/v1` | Perilaku |
| --- | --- |
| `GET /content/policy` | Membaca konfigurasi efektif Content Factory |
| `POST /content/projects` | Membuat proyek dengan `division_id`, `agent_id`, `topic`, dan header `Idempotency-Key` UUID v4 |
| `GET /content/projects/{id}` | Membaca status, hasil, percobaan, riwayat tahap, biaya, dan tanda terima |
| `POST /content/projects/{id}/cancel` | Membatalkan tahap aktif, termasuk ketika worker masih memegang klaim |
| `POST /content/projects/{id}/retry` | Mengantrekan ulang tahap gagal yang aman untuk dicoba ulang |
| `POST /tasks/{id}/action` | Mengambil keputusan atas proposal yang ditampilkan |

`publish_at` menerima RFC 3339. Alternatifnya, `publish_local` menerima waktu lokal ISO tanpa offset dan diartikan sebagai Asia/Jakarta. Tahap publikasi baru dapat diklaim setelah jadwal. Jika `targets` kosong, tujuan default adalah YouTube simulasi. Metadata dapat memuat `title`, `description`, `caption`, `hashtags` dan `thumbnail_asset_id`. Referensi thumbnail muncul di proposal. Upload thumbnail nyata belum terhubung.

Mode workflow MVP adalah `MOCK_MODE=true`, `DRY_RUN=true`, `AUTO_PUBLISH=false`, `REQUIRE_APPROVAL=true`, dan `PAID_API_ENABLED=false`. Worker menjalankan riset, pembuatan materi, Drive, dan publikasi sebagai simulasi. OAuth Google dapat diaktifkan terpisah dengan `CONTENT_GOOGLE_OAUTH_ENABLED=true` sambil mempertahankan mode simulasi worker. Transport API resmi tersedia sebagai library untuk tahap integrasi berikutnya.

## Batas transport publikasi

Dalam simulasi, Drive membuat representasi `AI Content Factory` dengan `01_Research` sampai `12_Reports`, atau memakai referensi folder utama yang diberikan. Setelah fitur live dihubungkan, ID file Drive yang dicadangkan dapat dipakai ulang setelah timeout. Session URI harus diperlakukan sebagai secret, disimpan terenkripsi, dan dipantau lewat offset server sebelum melanjutkan. Pada YouTube, putus koneksi setelah request terakhir memerlukan rekonsiliasi sebelum membuat sesi upload baru. Profil live YouTube harus dikonfirmasi pemiliknya. Transport saat ini meminta video privat. [Drive resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads), [YouTube resumable uploads](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol).
