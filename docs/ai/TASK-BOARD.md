# Papan tugas Sprint 2

Status awal semua kartu adalah SIAP DIKERJAKAN. Status branch tidak menyatakan fitur sudah jadi. Untuk hemat konteks, laporkan progres di ringkasan jalur, jangan edit papan bersama dari empat branch.

| Jalur | Branch | Pemilik | Batas tulis |
|---|---|---|---|
| BE | sprint2/backend | Codex CLI | backend/ termasuk migrasi baru dan unit test |
| FE | sprint2/frontend | Gemini IDE | frontend/ termasuk lockfile dan tes UI |
| QA | sprint2/qa | Codex Cloud | tests/sprint2/ termasuk fixture, runner dan README |
| INF | sprint2/infrastructure | Antigravity Remote | docker-compose.yml, docker/, .dockerignore, .github/workflows/ci.yml, docs/infra/ |

Setiap jalur juga boleh menulis docs/progress/sprint2/<nama-branch-tanpa-sprint2>/SUMMARY.md. Misalnya docs/progress/sprint2/backend/SUMMARY.md. Gunakan status IN_PROGRESS, BLOCKED, READY_FOR_REVIEW atau VERIFIED dengan bukti. Bila perlu mengubah file jalur lain, minta pemilik jalur menanganinya.

## Tahap A · Mulai bersamaan

| Kartu | Jalur | Hasil | Uji |
|---|---|---|---|
| S2-01 | BE | Tahan aksi eksternal, simpan proposal immutable, validasi keputusan atomik dan cegah chaining dini | T01 |
| S2-03 | BE | Idempotency-Key pada commands, constraint unik dan transaksi | T03 |
| S2-05 | FE | Pertahankan draf, kunci per aksi, pakai ulang key, tampilkan proposal dan versi | T01, T03, T05 |
| S2-06 | FE | Pisahkan Task dari Message, samakan data settings dan mock | T06 |
| S2-07 | FE | Baca respons error sekali, bedakan gagal kirim dan gagal refresh | T07 |
| S2-08 | QA | Reproduksi worker lambat, crash, pemilik lama dan efek eksternal dengan pencatat tiruan | T01, T02 |
| S2-09 | QA | Uji HTTP konkurensi commands, approval dan konflik versi | T03, T06 |
| S2-11 | INF | Batasi binding Postgres pengembangan ke loopback dan validasi persistensi tanpa menghapus data | T11 |

## Tahap B · Setelah fondasi masing-masing jalur ada

| Kartu | Jalur | Hasil | Uji |
|---|---|---|---|
| S2-02 | BE | Heartbeat, token klaim dan finalisasi aman untuk hasil, biaya dan log | T02 |
| S2-04 | BE | Pertahankan Unicode yang valid saat penyimpanan dan chaining | T04 |
| S2-10 | FE | Runner npm test noninteraktif, tes interaksi dan batasi polling artefak | T05–T08 |
| S2-12 | INF | Rencana container development, path workspace bersama dan health check lokal | T12 |
| S2-13 | INF | Pertahankan CI lama, sambungkan npm test dan runner QA setelah tersedia di gabungan | T13 |

QA dan FE sepakati fixture dari API-CONTRACT.md. INF mengonsumsi runner QA dan FE tanpa menulis ulang. Jangan menandai tes gabungan lulus ketika runner belum ada. Review silang BE ↔ QA dan FE ↔ INF. Jika perubahan kontrak diperlukan, hentikan hanya bagian bergantung dan laporkan ke koordinator.
