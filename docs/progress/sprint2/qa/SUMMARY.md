# Ringkasan QA Sprint 2

**Status jalur QA (`S2-08`, `S2-09`):** `READY_FOR_REVIEW`  
**Status gerbang CI gabungan (`T13`):** `BLOCKED` oleh ketiadaan runner tes frontend (`frontend/package.json#scripts.test` / kartu `S2-10` pada `sprint2/frontend`).

## Identitas Git

| Item | Nilai |
| --- | --- |
| Repository | `MochParhand/automation` |
| Branch kerja | `sprint2/qa` |
| Basis integrasi (`integration/sprint-2`) | `06d4080aa081939bf5050561cb178d58b720648f` |
| `origin/sprint2/qa` sebelum sinkronisasi | `c5d99c8ee6dda3d2bd5c5a5ba7ecc8effc9ef0ae` |
| Commit implementasi suite & runner QA | `01102cd80ffdf97875850b26d0734d712d890606` |

Seluruh perubahan berada strictly dalam batas kepemilikan QA (`tests/sprint2/**` dan `docs/progress/sprint2/qa/SUMMARY.md`). Source code backend, frontend, Docker, dan `.github/workflows/ci.yml` tidak diubah di branch ini.

## Ringkasan Hasil Pengujian

Eksekusi penuh terhadap database **PostgreSQL 16.16** terisolasi (`automation_test` di container lokal `127.0.0.1:55442`, binary `core-api.exe` & `worker.exe` hasil `cargo build --workspace --locked --bins`, serta server HTTP loopback tiruan untuk LLM dan webhook):

| Metrik | Jumlah |
| --- | ---: |
| **Total test dieksekusi** | **28** |
| **PASS** | **28** |
| **FAIL** | **0** |
| **SKIPPED** | **0** |
| Durasi suite penuh | `110.90s` (`exit code 0`) |

### Pemeriksaan Prasyarat, Pengulangan & Kondisi Batas Runner (`tests/sprint2/run.py`)

| Skenario Pemeriksaan | Perintah / Kondisi | Exit Code | Hasil Aktual |
| --- | --- | ---: | --- |
| Penolakan DB nonlokal | `TEST_DATABASE_URL=postgres://ci:ci_only@10.0.0.5:5432/automation_test python tests/sprint2/run.py` | `2` | Ditolak: host bukan loopback lokal (`10.0.0.5`). |
| Penolakan nama DB tanpa `_test` | `TEST_DATABASE_URL=postgres://ci:ci_only@127.0.0.1:55442/automation python tests/sprint2/run.py` | `2` | Ditolak: nama database harus berakhiran `_test`. |
| Eksekusi penuh pada DB uji kosong | `python tests/sprint2/run.py` | `0` | Bootstrap `POST /api/v1/auth/setup`, `TOTAL=28 \| PASS=28 \| FAIL=0 \| SKIPPED=0`. |
| Eksekusi ulang via login pada DB sama | `python tests/sprint2/run.py --pattern test_auth.py` | `0` | Masuk via `POST /api/v1/auth/login`, `TOTAL=4 \| PASS=4 \| FAIL=0 \| SKIPPED=0`. |
| Penolakan jika 0 skenario dijalankan | `python tests/sprint2/run.py --pattern nonexistent_*.py` | `1` | Gagal non-zero: `ERROR QA: Tidak ada skenario test yang ditemukan untuk dijalankan.` |

### Cakupan Suite per Modul

| Modul | Kriteria | Skenario Teruji | Hasil |
| --- | --- | --- | --- |
| `tests/sprint2/test_commands.py` | `T03` | Perintah normal tanpa key (legacy compat), replay identik, 6 request konkuren paralel + payload semantik sama, konflik `409 IDEMPOTENCY_CONFLICT`, key invalid `400 INVALID_IDEMPOTENCY_KEY`, isolasi key per divisi, preflight CORS `Idempotency-Key`. | `7/7 PASS` |
| `tests/sprint2/test_approval.py` | `T01` | Aksi `webhook_post` & `youtube_upload` tertahan sebelum approval (`artifact_refs`, redaksi `[REDACTED]` di preview), cegah chaining sebelum final approve, double concurrent approve (`200` + `409`), reject (`0` panggilan + blokir approve susulan), revise (v1 `superseded` -> v2 baru), missing/stale `proposal_id` (`409 STALE_PROPOSAL`), state conflict (`409 TASK_STATE_CONFLICT`), audit log `action_decision_audit`. | `4/4 PASS` |
| `tests/sprint2/test_worker.py` | `T02` | Provider lambat 11s melintasi 2 periode lease 5s dijaga heartbeat (1 klaim, 1 LLM call, 1 baris `api_usage`), pemulihan crash `worker-1` setelah lease expiry oleh `worker-2` + fencing `claim_token` + deduplikasi `api_usage_claim_step_idx`, aksi eksternal terhenti (`reconcile_required`, `failed`) tanpa pengiriman ulang setelah crash saat `executing`. | `3/3 PASS` |
| `tests/sprint2/test_auth.py` | `T09` | Penolakan anonim/token salah (`401`), login/me/health/logout mencabut sesi, matriks RBAC `viewer`/`member`/`admin`, perubahan user mencabut sesi aktif, serta verifikasi tidak ada secret/hash bocor di respons `/providers`, `/settings`, `/users`. | `4/4 PASS` |
| `tests/sprint2/test_settings.py` | `T04`, `T06` | Alias `notification_webhook_url` & `notify_webhook_url`, simpan/pertahankan/hapus token Telegram terenkripsi (`••••`), penolakan URL tidak valid (`400`), pemisahan kontrak `Task` vs `Message`, UTF-8 Indonesia/Arab/emoji/baris baru hingga chaining, trigger DB `action_proposals_immutable`, batas panjang dokumen `knowledge_docs`. | `4/4 PASS` |
| `tests/sprint2/test_regression.py` | `T10` | `/health` & `/tools`, penyimpanan provider terenkripsi (`enc:v1:`), auto-fallback provider pada HTTP `503` (termasuk endpoint mock `/v1beta/interactions`), batas anggaran `409 BUDGET_EXCEEDED` & `/usage/summary` & `/activity`, artefak workspace UTF-8 & blokir path traversal, validasi & eksekusi live cron scheduler 6-field, knowledge & opsi intelligence. | `6/6 PASS` |

## Bug yang Ditemukan pada Basis `integration/sprint-2` (`06d4080`)

Catatan: Sesuai aturan kepemilikan QA, **tidak ada source code aplikasi yang diubah pada branch `sprint2/qa`**. Temuan berikut dicatat untuk ditindaklanjuti pemilik jalur terkait:

### 1. `[P1]` Adapter Gemini `/v1beta/interactions` belum menangani step `function_call` & `LlmError::Response` tidak memicu fallback

- **Lokasi kode:** `backend/crates/shared/src/llm.rs` (`LlmError::retryable` baris 28–30; `extract_interactions_text` baris 161–175).
- **Reproduksi:**
  1. Daftarkan provider dengan `adapter_type = "gemini"` dan API key berawalan `AQ.` (memicu `GeminiMode::Interactions` ke `/v1beta/interactions`).
  2. Jalankan agen yang memiliki tool (mis. `web_search`), di mana endpoint Gemini Interactions merespons `status: "requires_action"` dengan step `{"type": "function_call", "name": "web_search", "arguments": {"query": "..."}}` tanpa blok `text`.
- **Expected result:** Backend mengekstrak `function_call` menjadi format tool call internal worker (`{"tool": ..., "arguments": ...}`) atau jika respons provider malformed, `generate_with_fallback` melakukan fallback ke `fallback_provider_id`.
- **Actual result:** `extract_interactions_text` mengembalikan `None` sehingga muncul error `malformed provider response: missing Gemini interaction output text`, dan karena `LlmError::Response` tidak termasuk `retryable()`, worker tidak mencoba provider fallback.

### 2. `[P2]` Field `memory_since` pada `agents` tidak ikut terserialisasi pada respons JSON `Agent`

- **Lokasi kode:** `backend/crates/shared/src/models.rs` (`struct Agent` baris 48–63) & `backend/crates/core-api/src/intelligence.rs` (`options` baris 10–29).
- **Reproduksi:**
  1. Panggil `PUT /api/v1/agents/{id}/intelligence` dengan payload `{"memory_enabled": true, "supervisor": false, "forget": true}`.
  2. Periksa JSON respons API vs kolom `memory_since` di tabel PostgreSQL `agents`.
- **Expected result:** Bila UI atau klien API ingin menampilkan kapan batas "lupakan hasil lama" ditetapkan, field `memory_since` ikut tersedia di respons JSON `Agent`.
- **Actual result:** PostgreSQL mengisi `agents.memory_since = clock_timestamp()` dengan benar, tetapi `struct Agent` belum memuat field `memory_since` sehingga nilainya tidak dikembalikan di respons HTTP.

## Kesiapan Integrasi

- **Kompatibilitas CI (`.github/workflows/ci.yml`):** `tests/sprint2/run.py` menggunakan Python 3 standard library murni (tanpa `pip install` atau dependency eksternal), mendukung `TEST_DATABASE_URL`, `API_TOKEN`, dan `SECRET_ENCRYPTION_KEY` langsung dari job `qa-regression`.
- **Syarat integrasi penuh (`T13`):** Suite QA (`tests/sprint2/run.py`) siap digabungkan ke `integration/sprint-2`. Kelulusan menyeluruh gerbang `T13` serta kriteria UI `T05`, `T07`, `T08` dan verifikasi UI `T06`/`T10` masih bergantung pada pengiriman `scripts.test` & implementasi frontend Sprint 2 di `sprint2/frontend`.
- **Risiko tersisa:** Pengujian lokal QA dijalankan pada Windows menggunakan container PostgreSQL 16.16 terisolasi dengan mock loopback (tidak memanggil API berbayar, Telegram nyata, maupun upload YouTube nyata); verifikasi runner pada lingkungan Linux GitHub Actions akan terkonfirmasi langsung saat CI `qa-regression` berjalan setelah push `sprint2/qa`.

## File yang Diubah di `sprint2/qa`

- `tests/sprint2/run.py`
- `tests/sprint2/README.md`
- `tests/sprint2/fixtures/__init__.py`
- `tests/sprint2/fixtures/config.py`
- `tests/sprint2/fixtures/pg.py`
- `tests/sprint2/fixtures/http_client.py`
- `tests/sprint2/fixtures/processes.py`
- `tests/sprint2/fixtures/harness.py`
- `tests/sprint2/mocks/__init__.py`
- `tests/sprint2/mocks/servers.py`
- `tests/sprint2/test_commands.py`
- `tests/sprint2/test_approval.py`
- `tests/sprint2/test_worker.py`
- `tests/sprint2/test_auth.py`
- `tests/sprint2/test_settings.py`
- `tests/sprint2/test_regression.py`
- `docs/progress/sprint2/qa/SUMMARY.md`
