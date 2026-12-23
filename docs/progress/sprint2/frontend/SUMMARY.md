# Frontend Sprint 2

**Status READY_FOR_REVIEW**

- Branch kerja `sprint2/frontend`. Basis remote awal `c5d99c8ee6dda3d2bd5c5a5ba7ecc8effc9ef0ae` disinkronkan lewat fast-forward ke `origin/integration/sprint-2` pada `06d4080aa081939bf5050561cb178d58b720648f`.
- Commit implementasi yang diverifikasi `a4262b21697ad35fcf701b7f6e90c8ed87da7f98`.
- Kartu yang dikerjakan meliputi S2-05, S2-06, S2-07 dan S2-10.

## Implementasi

- Perintah memakai satu UUID v4 per niat pengiriman dan kunci yang sama saat payload identik dicoba ulang, termasuk setelah reload dalam sesi browser yang sama. Penguncian sinkron mencegah submit ganda. Draf perintah dan JSON dipertahankan saat pengiriman gagal. Konflik idempotensi meminta perubahan payload sebelum pengiriman baru. Jika penyegaran gagal setelah POST berhasil, kartu dari `Task.id` tetap tersedia dan tombol Segarkan hanya mengulang pembacaan.
- Kartu persetujuan menunjukkan alat, tujuan, ringkasan, versi dan ID proposal. Setujui, Tolak dan Revisi memakai proposal yang ditampilkan. Konflik 409 menyegarkan percakapan dan meminta keputusan baru yang eksplisit. Penguncian berlaku per tugas. Catatan revisi disimpan per tugas dan tetap ada saat keputusan gagal.
- Respons mutasi bertipe `Task` dan umpan bertipe `Message` dengan `task_id`. Kedua alias webhook dan status token didukung di Settings dan mode demo. Form hanya mengirim field yang berubah. Penghapusan token dilakukan melalui pilihan eksplisit.
- HTTP error dibaca sekali dan mempertahankan status serta kode. Respons JSON, teks biasa dan kosong ditangani. Kegagalan penyimpanan mempertahankan formulir divisi, agen, provider dan Settings. Kontrol admin dan keputusan tugas mengikuti hak akses.
- Dashboard mempertahankan tiga kolom pada desktop. Panel konteks dapat dibuka dan ditutup di tablet dan ponsel. UI menampilkan kondisi memuat, kosong, offline, atau gagal menyegarkan percakapan. Polling chat dibatasi pada tab aktif, memakai cache daftar artefak per versi tugas dan mengabaikan respons lama setelah perpindahan divisi, mode atau API.

## File yang berubah

- `frontend/src/App.tsx` dan `frontend/src/index.css`
- `frontend/src/components/AgentsView.tsx`, `ContextRail.tsx`, `DivisionSidebar.tsx`, `GroupChatView.tsx`, `NotificationsModal.tsx` dan `ProvidersView.tsx`
- `frontend/src/lib/api.ts`, `mockStore.ts`, `tasks.ts`, `useCommandDraft.ts` dan `useDivisionFeed.ts`
- `frontend/src/types/api.ts`, `frontend/package.json` dan `frontend/package-lock.json`
- `frontend/tests/contracts.test.ts`, `frontend/tests/workspace.test.tsx` dan laporan ini

## Cakupan verifikasi

- `npm ci` keluar dengan kode 0 pada Node.js 22.18.0.
- `npm test` keluar dengan kode 0. Vitest menjalankan 29 tes pada dua file dengan 29 lulus, 0 gagal dan 0 dilewati. Rinciannya 20 tes interaksi workspace serta 9 tes kontrak HTTP dan mode demo.
- `npm run build` keluar dengan kode 0. TypeScript, bundel produksi dan service worker PWA berhasil dibangun.
- Smoke test browser Edge lulus pada viewport 360×800, 820×900 dan 1440×1000. Pengujian memeriksa tiga kolom desktop, panel konteks pada layar kecil dan tampilan proposal. Draf tetap ada ketika panel konteks dibuka dan ditutup.
- Bukti UI mencakup keputusan proposal dan hasil biasa pada T01, retry aman dan konflik pada T03, serta T05–T09 untuk draf, Settings, error, polling dan izin kontrol. [GitHub Actions branch frontend](https://github.com/MochParhand/automation/actions/workflows/ci.yml?query=branch%3Asprint2%2Ffrontend).
- Frontend diuji dengan respons API sintetis dan browser lokal. Bukti integrasi backend tetap dicatat di [laporan integrasi](../integration/SUMMARY.md). Bukti T13 gabungan masih bergantung pada sinkronisasi jalur frontend dan runner QA ke branch integrasi.
- Audit instalasi masih mencatat tiga advisori moderat pada dependensi build PWA yang sudah muncul di lockfile basis `06d4080`. Audit dependensi produksi tidak melaporkan advisori.
