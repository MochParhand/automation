# Sprint 1 • Audit paralel

Tujuan sprint adalah menemukan penghambat alur kirim perintah → antre → dijalankan → menunggu persetujuan → revisi atau persetujuan. Gunakan data uji. Jangan memublikasikan konten.

## Mulai

Gunakan dua sesi dengan salinan terpisah dari setup/ai-sprint-1. Pilih branch tersebut di sesi cloud atau gunakan git worktree lokal. Bila cloud hanya membaca main, gunakan worktree lokal atau salin instruksi jalur dari dokumen ini ke sesi cloud. Pastikan commit aplikasi sama. Perubahan lokal yang belum di-commit tidak ikut ke cloud.

| Jalur | Pemilik | Hasil tunggal |
| --- | --- | --- |
| BE | Codex | docs/audit/backend/SUMMARY.md |
| FE | Gemini di Antigravity | docs/audit/frontend/SUMMARY.md |

Kirim prompt sesuai jalur. Jika sesi cloud akan berakhir, simpan hasil melalui unduhan atau salin ringkasannya sebelum menutup sesi. Jangan masukkan hasil sensitif ke repo publik.

## Prompt BE untuk Codex

Baca AGENTS.md. Kerjakan jalur BE Sprint 1 sampai laporan selesai. Telusuri satu tugas dari route Axum ke tabel tasks, claim_task, eksekusi tool, hasil, approval dan next_agent_id. Dokumentasikan method, path, bentuk data minimum, status dan error untuk dibandingkan dengan FE. Periksa bagaimana worker memulihkan tugas lama, apa yang memperbarui updated_at, dan apakah dua worker bisa mengulang efek samping saat pekerjaan melewati 10 menit. Bedakan risiko teoritis dari kegagalan yang terbukti. Periksa perilaku 503 dan fallback bila hanya ada satu provider. Bandingkan port Compose dengan konfigurasi yang didokumentasikan. Jangan mulai worker atau memanggil layanan nyata.

Dari backend jalankan cargo check --workspace --locked -j 1 lalu cargo test --workspace --locked -j 1 bila prasyarat aman. Jika build gagal simpan error relevan dan hindari pengulangan yang sama. Batasi keluaran pada tiga masalah terpenting dan bukti. Simpan laporan BE sesuai tabel.

## Prompt FE untuk Gemini

Baca AGENTS.md. Kerjakan jalur FE Sprint 1 sampai laporan selesai. Telusuri frontend/src/App.tsx, frontend/src/lib/api.ts, tipe dan komponen terkait. Bedakan mode demo dari panggilan API nyata. Periksa kirim perintah, status menunggu persetujuan, revisi, penolakan, persetujuan dan pratinjau artefak. Bandingkan method, path, payload dan status dengan route Axum secara baca saja. Periksa perubahan alamat API tersimpan, koneksi gagal dan klik ganda. Periksa tampilan HP jika browser tersedia. Tandai semua skenario yang belum dicoba.

Di salinan bersih frontend jalankan npm ci kemudian npm run build. Jika ada node_modules yang sedang dipakai, gunakan salinan baru. Periksa npm run sebelum memilih skrip tes. Jangan menambah dependensi. Bedakan build sukses dari tes perilaku. Simpan laporan FE sesuai tabel.

## Format kedua laporan

- Jalur, SHA awal, versi tool dan status Git awal/akhir.
- Tabel langkah, method/path, payload minimum, status harapan, bukti file dan baris.
- Perintah, direktori, exit code, jumlah tes dan penyebab jika BLOCKED.
- Maksimal tiga temuan dengan ID BE-01 atau FE-01, prioritas, bukti, dampak dan tes penerimaan.
- Satu rekomendasi perubahan terkecil untuk sprint berikutnya.

## Review silang

Setelah kedua laporan ada, bandingkan rute, JSON dan status tugas. Minta masing-masing agen meninjau satu temuan teratas dari agen lain berdasarkan kode yang sama tanpa mengulang build. Bila berbeda, catat langkah reproduksi. Prioritaskan kegagalan build, kehilangan data, tindakan ganda atau biaya ganda sebelum perubahan tampilan. Selesaikan audit sebelum implementasi. Jangan merge otomatis.
