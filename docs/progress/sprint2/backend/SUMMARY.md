# Sprint 2 Progress Report — Backend (`sprint2/backend`)

**Status:** `VERIFIED`  
**Jalur / Branch:** BE · `sprint2/backend`  
**Basis awal:** `origin/sprint2/backend` (`c5d99c8`) digabung dengan `integration/sprint-2` (`1d713f5`) pada merge commit `32d76ac`

## Commit SHA (sprint2/backend)

- `32d76ac` — Merge branch `integration/sprint-2` into `sprint2/backend`
- `8243667` — `feat(backend): add Sprint 2 schema migration, shared safety models, and cron bounds validation`
- `cf840f8` — `feat(core-api): implement Idempotency-Key, atomic action proposals, RBAC/settings hardening, and integration tests`
- `55f8782` — `feat(worker): implement leases, heartbeat, stale fencing, proposal gating, UTF-8 integrity, and worker tests`
- Commit laporan ini menyusul setelah SHA kode di atas.

---

## Masalah yang Ditemukan

1. **Eksekusi tool berefek eksternal sebelum persetujuan (P0 / BE-01):** `worker` mengeksekusi `webhook_post`, `youtube_upload`, dan `workspace_run_command` di tengah `run_agent` sebelum `waiting_approval`, tanpa snapshot proposal immutable, versi proposal, atau audit keputusan.
2. **Kepemilikan worker & lease tidak aman (P0 / BE-02):** `claim_task` memulihkan task hanya berdasarkan `updated_at < now() - 10 minutes` tanpa `claim_token`, tanpa *heartbeat*, tanpa `lease_expires_at`, dan finalisasi `waiting_approval`/`failed` tidak memverifikasi kepemilikan klaim. Selain itu transaksi `charge` memegang `FOR NO KEY UPDATE` pada `divisions` di sepanjang panggilan HTTP LLM.
3. **Tidak ada Idempotency-Key pada command API (P0 / S2-03):** `POST /divisions/:id/commands` selalu membuat baris `tasks` baru, serta `CorsLayer` belum mengizinkan header `Idempotency-Key`.
4. **Penghilangan karakter Unicode (P0 / BE-03 / S2-04):** `sanitize_for_db` di worker membuang emoji, huruf Arab, dan karakter multibahasa di luar Latin-1; `intelligence.rs` juga menghitung panjang byte pada filter istilah.
5. **Temuan P1 tambahan:**
   - `settings.rs` menyimpan `telegram_bot_token` dalam bentuk *plaintext* di database (berbeda dari `llm_providers.api_key` yang sudah terenkripsi AES-256-GCM).
   - `create_agent` / `patch_agent` belum memvalidasi keanggotaan `allowed_tools`, aktivitas/duplikasi provider, maupun ekspresi `schedule_cron`.
   - `tokio-cron-scheduler` lokal melakukan *short-circuit* validasi field dan memakai rentang `0..=59` untuk seluruh field kalender; `enqueue_scheduled` belum menyaring `divisions.is_active = true`.
   - `ApiError` belum menyertakan field `"code"` stabil sesuai kontrak error target.
   - `clippy::unused_io_amount` pada test HTTP `crates/shared/src/llm.rs` menghalangi `cargo clippy --all-targets`.

---

## Perubahan yang Dilakukan

### P0 — Keamanan & Konsistensi
- **Approval Before Execution:**
  - `shared::tools::requires_approval` mengklasifikasikan `webhook_post`, `youtube_upload`, dan `workspace_run_command` sebagai aksi yang wajib disetujui.
  - Worker menahan pemanggilan eksternal saat fase perencanaan, memvalidasi pratinjau aman (menghapus *userinfo/query token* dari `target_label` dan menyensor field sensitif dari ringkasan), merekam SHA-256 `artifact_refs`, membuat baris `action_proposals` immutable (dilindungi trigger SQL `enforce_action_proposal_immutability`), dan menyimpan `output_result.pending_action` ke task dalam status `waiting_approval`.
  - `POST /tasks/:id/action` mengunci baris `tasks` (`FOR UPDATE`) dan `action_proposals` (`FOR UPDATE`), memvalidasi `proposal_id` (mengembalikan `409 STALE_PROPOSAL` bila hilang/kedaluwarsa/tidak cocok, atau `409 TASK_STATE_CONFLICT` bila status task bukan `waiting_approval`), mencatat audit di `action_decision_audit`, serta menjaga agar persetujuan proposal mengantrekan eksekusi satu kali (`status = 'queued'`, `approved_proposal_id`) **tanpa** memicu `next_agent_id` atau supervisor dispatch.
  - Eksekusi proposal memindahkan status proposal ke `'executing'` secara atomik sebelum pemanggilan eksternal, memverifikasi integritas SHA-256 artefak, menjalankan snapshot tepat satu kali, dan kembali ke `waiting_approval` tanpa `pending_action` sebelum persetujuan hasil akhir dapat memicu chaining. Bila worker berhenti saat `'executing'` atau terjadi error tidak pasti, retry otomatis dihentikan dan proposal ditandai `'reconcile_required'`.
- **Worker Reliability:**
  - Menambahkan `worker_id`, `claim_token`, `lease_expires_at`, `heartbeat_at`, `attempt_count`, dan `WorkerConfig` (default lease 60 detik via `WORKER_LEASE_SECONDS`, heartbeat setiap `lease/3`).
  - `HeartbeatGuard` memperbarui lease selama eksekusi berjalan tanpa menahan transaksi DB selama panggilan HTTP LLM.
  - Seluruh penulisan `api_usage`, `task_logs` (`log_task_fenced`), `waiting_approval`, dan `fail_task_fenced` dipagari oleh `claim_token`; worker usang menghentikan eksekusi (`StaleClaimError`) dan tidak dapat menulis hasil, biaya, atau log.
  - `api_usage` memiliki constraint unik `(task_id, claim_token, step_seq)` untuk mencegah pencatatan biaya ganda.
- **Idempotency:**
  - `POST /divisions/:id/commands` memvalidasi header opsional `Idempotency-Key` (harus UUID v4 valid, bila invalid mengembalikan `400 INVALID_IDEMPOTENCY_KEY`), mengunci `(division_id, idempotency_key)` dengan `pg_advisory_xact_lock`, membandingkan payload kanonis secara semantik via `canonicalize_json` + JSONB (`409 IDEMPOTENCY_CONFLICT` bila isi berbeda), dan menjamin replay paralel maupun ulang mengembalikan `200` dengan `Task.id` yang sama tanpa menambah baris task atau log.
  - `CorsLayer` mengizinkan header `Idempotency-Key` pada preflight CORS.
- **Data Integrity (UTF-8):**
  - Mengganti perilaku stripping di `sanitize_for_db` dengan `shared::models::sanitize_pg_text` dan `truncate_utf8_chars`: hanya membuang byte NUL (`\0`) yang ditolak PostgreSQL TEXT, sambil mempertahankan teks Indonesia, Arab, emoji, dan baris baru di seluruh hasil, log, serta input agen berantai.

### P1 — Validasi & Hardening
- **Authentication & Secrets:** perbandingan `API_TOKEN` pada `/auth/setup` memakai fungsi waktu konstan berbasis digest (`constant_time_eq`); `telegram_bot_token` di `settings` kini dienkripsi AES-256-GCM saat disimpan, didekripsi pada `GET /settings` maupun `worker::notifications`, dimigrasi otomatis oleh `encrypt_existing_keys`, dan menolak string kosong pada `telegram_bot_token` (harus `null` untuk menghapus).
- **RBAC:** `check_rbac` memperketat pola endpoint mutasi untuk `member` (`/divisions/{uuid}/commands` dan `/tasks/{uuid}/action`).
- **Validasi Agen & Scheduler:** `create_agent` dan `patch_agent` memvalidasi tool terhadap `BUILTIN_TOOLS` (`400 UNKNOWN_TOOL`), ekspresi cron (`400 INVALID_CRON`), serta keaktifan divisi dan provider (`primary != fallback`). `tokio-cron-scheduler` kini memvalidasi seluruh field dan rentang kalender (`0..=59`, `0..=23`, `1..=31`, `1..=12`, `0..=7`), dan `enqueue_scheduled_at` mensyaratkan `divisions.is_active = true`.
- **Error Contract:** `ApiError` mengeluarkan `{"error": "...", "code": "..."}` sambil mempertahankan status HTTP yang sesuai.

---

## Migration Baru

- `backend/crates/core-api/migrations/20261222000001_sprint2_safety_reliability.sql` (bersifat aditif, tanpa mengubah migrasi lama):
  - Kolom baru di `tasks`: `worker_id`, `claim_token`, `lease_expires_at`, `heartbeat_at`, `attempt_count`, `approved_proposal_id` + index `tasks_lease_idx`.
  - Tabel `command_idempotency` dengan `PRIMARY KEY (division_id, idempotency_key)`.
  - Tabel `action_proposals` + unique partial index `action_proposals_one_pending_idx` + trigger immutability `action_proposals_immutable` + FK `tasks_approved_proposal_fk`.
  - Tabel `action_decision_audit`.
  - Kolom `claim_token` dan `step_seq` di `api_usage` + unique index `api_usage_claim_step_idx`.

---

## Perubahan Kontrak API

Seluruh rute lama tetap kompatibel ke belakang:
- `POST /api/v1/divisions/:id/commands`: mendukung header baru `Idempotency-Key` (UUID v4) dan mengizinkannya di CORS preflight; key tidak valid → `400 INVALID_IDEMPOTENCY_KEY`; payload berbeda pada key sama → `409 IDEMPOTENCY_CONFLICT`.
- `POST /api/v1/tasks/:id/action`: menerima field opsional `proposal_id` (wajib saat task memiliki `output_result.pending_action`; hilang/kedaluwarsa/tidak cocok → `409 STALE_PROPOSAL`; status task non-`waiting_approval` → `409 TASK_STATE_CONFLICT`).
- Format error standar baru: `{"error": "<pesan>", "code": "<KODE_STABIL>"}`.
- `GET/PUT /api/v1/settings`: tetap mengembalikan `telegram_bot_token` (tersamar), `telegram_bot_token_masked`, `has_telegram_bot_token`, `telegram_chat_id`, `notify_webhook_url`, dan `notification_webhook_url`.

---

## Daftar File yang Berubah

- `backend/crates/core-api/migrations/20261222000001_sprint2_safety_reliability.sql` *(baru)*
- `backend/crates/core-api/src/lib.rs` *(baru)*
- `backend/crates/core-api/src/main.rs`
- `backend/crates/core-api/src/auth.rs`
- `backend/crates/core-api/src/operations.rs`
- `backend/crates/core-api/src/settings.rs`
- `backend/crates/core-api/tests/sprint2_integration.rs` *(baru)*
- `backend/crates/shared/src/lib.rs`
- `backend/crates/shared/src/llm.rs`
- `backend/crates/shared/src/models.rs`
- `backend/crates/shared/src/secrets.rs`
- `backend/crates/shared/src/tools.rs`
- `backend/crates/shared/src/workspace.rs`
- `backend/crates/worker/src/lib.rs` *(baru)*
- `backend/crates/worker/src/main.rs`
- `backend/crates/worker/src/intelligence.rs`
- `backend/crates/worker/src/notifications.rs`
- `backend/crates/worker/src/tools/render_short_video.rs`
- `backend/crates/worker/src/tools/workspace_run_command.rs`
- `backend/crates/worker/tests/sprint2_worker.rs` *(baru)*
- `backend/vendor/tokio-cron-scheduler/src/lib.rs`

*(Seluruh file di luar `backend/` dan `docs/progress/sprint2/backend/` tidak disentuh; `backend/Cargo.lock` tidak berubah.)*

---

## Hasil Automated Testing

Pengujian dijalankan pada lingkungan Windows lokal dengan instance PostgreSQL 17.6 terisolasi di `127.0.0.1:5439` (`automation_sprint2_test` & `automation_sprint2_upgrade_test`) serta server mock HTTP loopback (`127.0.0.1:0`), tanpa menyentuh database aktif, `.env` pengguna, maupun API eksternal berbayar.

| Pemeriksaan | Direktori | Exit code | Hasil |
|---|---|---|---|
| `cargo fmt --all -- --check` | `backend/` | `0` | Lolos |
| `cargo check --workspace --locked -j 1` | `backend/` | `0` | Lolos |
| `cargo clippy --workspace --all-targets --locked -j 1` | `backend/` | `0` | Lolos (0 error; 9 warning pra-ada di tool `worker`) |
| `cargo test --workspace --locked -j 1` (`TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5439/automation_sprint2_test`) | `backend/` | `0` | **19 lulus, 0 gagal, 1 diabaikan** (`isolated_command` butuh image Docker `acc-command:local`) |
| Uji upgrade skema & data Sprint 1 → Sprint 2 (`automation_sprint2_upgrade_test`) | `backend/` | `0` | Migrasi aditif berhasil pada data pra-Sprint 2 |

Rincian hasil `cargo test`:
- `core-api/tests/sprint2_integration.rs` (**3 lulus**): `t03_idempotency_parallel_conflict_invalid_legacy_and_two_divisions`, `t01_proposal_approval_concurrency_revise_reject_and_chaining`, `p1_rbac_settings_encryption_and_agent_validation`.
- `worker/tests/sprint2_worker.rs` (**3 lulus**): `t01_worker_holds_external_webhook_until_approved_and_executes_once`, `t02_heartbeat_maintains_single_owner_and_recovers_safely_on_crash`, `t04_unicode_and_scheduler_respects_active_division`.
- `shared` unit tests (**6 lulus**), `tokio-cron-scheduler` unit tests (**2 lulus**), `worker` unit tests (**5 lulus, 1 ignored**).

### Cakupan Kriteria Penerimaan Backend

- **T01:** PASS pada uji integrasi `core-api` & `worker` (mock LLM + mock webhook loopback).
- **T02:** PASS pada uji integrasi `worker` (simulasi multi-periode lease via `WorkerConfig` pendek, recovery pasca-kedaluwarsa lease, pencegahan write dari worker usang, serta blokir retry efek eksternal `'executing'`).
- **T03:** PASS pada uji integrasi `core-api` (paralel POST, key invalid `400`, konflik `409 IDEMPOTENCY_CONFLICT`, replay key baru, klien lama tanpa header, dan dua divisi berbeda).
- **T04:** PASS pada unit & integrasi (teks Indonesia, Arab, emoji, baris baru dipertahankan; byte NUL `\0` disaring).

---

## Risiko Tersisa

1. PostgreSQL uji lokal menggunakan **PostgreSQL 17.6** karena container/Docker PostgreSQL 16 belum tersedia di mesin ini; kompatibilitas penuh dengan PostgreSQL 16 akan terverifikasi otomatis oleh job CI `.github/workflows/ci.yml` (`postgres:16-alpine`).
2. `isolated_command` (`workspace_run_command`) tetap berstatus `ignored` saat image `acc-command:local` / Docker runtime tidak terpasang.

---

## Ketergantungan pada Frontend atau Infrastructure

- **Frontend (`S2-05`–`S2-07`):** perlu menyimpan dan mengirim `Idempotency-Key` (UUID v4) yang sama saat retry jaringan, membaca `output_result.pending_action.proposal_id` dan mengirimkannya pada `POST /tasks/:id/action`, serta menangani status `409 STALE_PROPOSAL` / `TASK_STATE_CONFLICT` / `IDEMPOTENCY_CONFLICT` dengan format error `{"error","code"}`.
- **Infrastructure (`S2-13`) & QA (`S2-08`, `S2-09`):** workflow CI (`.github/workflows/ci.yml`) saat ini masih menjalankan `curl .../api/v1/health` tanpa token sesi dan tanpa `API_TOKEN` untuk `validate_setup` (Sprint 1 heritage) — pemilik jalur INF perlu menyesuaikan smoke test CI serta mengintegrasikan runner QA saat penggabungan cabang Sprint 2.
