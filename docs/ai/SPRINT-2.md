# Sprint 2 · Kendalikan eksekusi dan hilangkan duplikasi

Tujuan sprint adalah memastikan satu perintah menghasilkan satu tugas, keputusan pengguna berlaku pada versi yang dilihat, dan kegagalan jaringan tidak menghapus draf. Basis integration/sprint-2 menggabungkan main 1d713f5 dan setup/ai-sprint-2 c5d99c8. Laporan Sprint 1 adalah bukti historis. Dokumen ini menetapkan target implementasi. Perilaku tersebut belum dinyatakan lulus.

## Mulai tanpa mengulang audit

1. Buka branch jalur sendiri dari [papan tugas](TASK-BOARD.md). Sinkronkan dengan integration/sprint-2 sebelum mulai. Jangan mulai dari main atau sprint1/*.
2. Catat SHA awal dan cek perubahan lokal. Baca [kontrak](API-CONTRACT.md) dan hanya bagian [kriteria](ACCEPTANCE-CRITERIA.md) terkait. Lihat [pengujian](TESTING.md) untuk bukti yang harus dikumpulkan.
3. Kerjakan tahap A paralel. FE memakai respons tiruan untuk API baru. QA menulis tes reproduksi lebih dulu. INF menjaga pemeriksaan lama tetap berjalan.
4. Uji gabungan pada salinan sementara dari basis yang sama setelah keempat jalur siap. Periksa diff, gabungkan lokal BE → FE → QA → INF di salinan itu dan jalankan semua tes. Jangan push hasil integrasi tanpa arahan pemilik. Kembalikan kegagalan ke pemilik jalur.
5. Tahap B mengikuti hasil tahap A. Minta tinjauan silang dan persetujuan pemilik sebelum menggabungkan perubahan ke main.

## Bukti Sprint 1

- [BE](https://github.com/MochParhand/automation/blob/666a4332b3c0ed2e9418a1c9ada002e88207685c/docs/audit/backend/SUMMARY.md) menemukan urutan eksekusi sebelum persetujuan dan masalah Unicode melalui kode.
- [FE](https://github.com/MochParhand/automation/blob/c866c06de6b05808074e3eaf6e7a0881b0505f16/docs/audit/frontend/SUMMARY.md) menemukan masalah draf dan kontrak notifikasi. Pengujian interaksi browser masih diperlukan.
- [QA](https://github.com/MochParhand/automation/blob/92b10f6c27d0fee2bbd08b6fbefd86f49e92b970/docs/audit/qa/SUMMARY.md) mereproduksi dua panggilan provider tiruan dan dua ID untuk permintaan berulang. Skrip sementara perlu dijadikan tes permanen.
- [INF](https://github.com/MochParhand/automation/blob/b66b29399e5c904fbe14950ca5cf13c604275cd5/docs/audit/infrastructure/SUMMARY.md) mencatat tujuh penghambat deployment. INF-011, BE-02 dan QA-01 adalah satu masalah kepemilikan tugas.

## Batas sprint

Tetap di lingkungan uji. Autentikasi, isolasi perintah, perlindungan secret, backup teruji dan kesiapan deployment harus ditinjau sebelum akses publik. Tunda provider nyata, penambahan Hermes, n8n, LiteLLM dan pembelian VPS. Empat agen pengembangan tidak berarti empat worker produksi.
