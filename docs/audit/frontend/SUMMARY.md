# Laporan Audit Jalur FE — Sprint 1

## 1. Status Pekerjaan & Identitas Audit

| Item | Nilai |
| --- | --- |
| **Jalur / Tanggung Jawab** | Frontend (`FE` — Gemini di Antigravity) |
| **Status Pekerjaan** | **SELESAI (Audit Kode & Build) / SEBAGIAN BLOCKED (Verifikasi Browser & Live E2E)** |
| **Branch** | `sprint1/frontend` |
| **Commit SHA Basis Audit** | `d90b7bf1ecbba299f027600d3d8477e45d694a82` (source code `frontend/` & `backend/` identik dengan `763789637ad511eff30a67a3b4cd5200c21606c2`) |
| **Versi Tool** | Node `v22.18.0`, npm `11.6.2`, Git `2.50.1` |
| **Stack Frontend** | React `19.0.0`, TypeScript `5.7.3`, Vite `6.2.0` (`6.4.6`), Tailwind CSS `4.0.9`, `vite-plugin-pwa` `0.21.1`, `lucide-react` `0.475.0` |
| **Mode Audit** | Baca saja pada source code; tidak ada source code aplikasi yang diubah |

> **Pemisahan Bukti**: Temuan kontrak API, perilaku state, form, tombol, dan tata letak CSS berasal dari **bukti kode** (pembacaan 100% file `frontend/` dan perbandingan baca-saja dengan `backend/crates/core-api` & `backend/crates/shared`). Status build berasal dari **hasil pengujian aktual** pada salinan bersih terisolasi. Pengujian interaktif browser (desktop & mobile) serta E2E ke server live berstatus **BLOCKED**.

---

## 2. Ringkasan Pekerjaan Selesai vs Belum Selesai

### Pekerjaan yang Selesai
- Inventarisasi dan audit kode 100% file `frontend/` (`App.tsx`, `lib/api.ts`, `lib/format.ts`, `lib/mockStore.ts`, `types/api.ts`, seluruh komponen di `src/components/`, `index.css`, `landing.css`, `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`).
- Perbandingan baca-saja kontrak method, path, payload, dan status HTTP antara FE dan seluruh route Axum di `backend/crates/core-api/src/main.rs`, `settings.rs`, `shared/src/models.rs`, dan `shared/src/tools.rs`.
- Eksekusi `npm run`, `npm ci`, dan `npm run build` (`tsc -b && vite build`) di salinan bersih terisolasi di luar repositori.
- Klasifikasi status seluruh fitur (Berfungsi, Rusak, Belum Selesai, Masih Dummy) serta matriks audit seluruh halaman, tombol, dan form.
- Penyusunan prioritas temuan `P0/P1/P2/P3`, rekomendasi perbaikan, catatan review silang BE, dan acceptance criteria.

### Pekerjaan yang Belum Selesai (`BLOCKED`)
- Verifikasi visual & interaksi klik langsung di browser desktop pada seluruh halaman (`LandingPage`, `Ruang Chat`, `Agen AI`, `Provider & API Key`, `Pantau Biaya`, `NotificationsModal`, toggle Dark/Light Mode).
- Verifikasi tampilan responsif HP (viewport 360×800 / 390×844): cek kompresi header, drawer sidebar, bottom navigation, tombol approval, modal, dan scroll `LandingPage`.
- Uji runtime klik ganda & simulasi latency jaringan pada `POST /divisions/:id/commands` dan `POST /tasks/:id/action`.
- Uji runtime pratinjau artefak video/gambar/kode terhadap endpoint live `/api/v1/tasks/:task_id/artifacts/*filename`.
- Uji reload langsung pada URL `/app` dan perilaku pembaruan service worker PWA (`vite-plugin-pwa`).

---

## 3. Hasil Testing & Build Aktual

Seluruh perintah build dijalankan di **salinan bersih** `frontend` pada direktori sementara terisolasi di luar repositori (`<isolated-scratch>/frontend-clean`) tanpa menambah dependensi atau memodifikasi workspace.

| Perintah | Direktori | Exit Code | Jumlah Tes | Hasil Aktual & Catatan |
| --- | --- | --- | --- | --- |
| `npm run` | `<isolated-scratch>/frontend-clean` | `0` | `0` | Tersedia 3 skrip: `dev`, `build` (`tsc -b && vite build`), `preview`. **Tidak ada** skrip unit test, integration test, maupun linter di `package.json`. |
| `npm ci` | `<isolated-scratch>/frontend-clean` | `0` | `0` | 364 paket terpasang (53s). Catatan npm: 1 deprecation (`glob@11.1.0`), 3 moderate severity vulnerabilities pada dependensi dev/build. |
| `npm run build` | `<isolated-scratch>/frontend-clean` | `0` | `0` | **Build & typecheck sukses**: `tsc -b` lulus 0 error, `vite build` menghasilkan 1601 modul (`index.js` 359.65 kB / gzip 101.21 kB, `index.css` 47.24 kB / gzip 10.57 kB) dan PWA service worker (`sw.js`, precache 7 entri). *Catatan: build sukses tidak membuktikan perilaku runtime.* |
| Verifikasi browser interaktif (Desktop & HP 390×844) | `http://127.0.0.1:4173` (`vite preview`) | **BLOCKED** | `0` | Chrome DevTools remote debugging tidak aktif (`DevToolsActivePort` tidak ditemukan di profil Chrome lokal). Server preview telah dimatikan kembali. |
| Tes E2E ke Backend Live | — | **BLOCKED** | `0` | Sesuai aturan Sprint 1, tidak menjalankan backend Rust/DB aktif maupun memanggil layanan/provider berbayar. |

---

## 4. Tabel Kontrak Alur Inti (FE vs Route Axum Backend)

Semua route backend berada di bawah prefix `/api/v1` (`backend/crates/core-api/src/main.rs:122`).

| Langkah / Fitur | Method & Path | Payload Minimum (FE → BE) | Status & Respon Harapan | Bukti Kode FE | Bukti Kode BE (Axum) | Kesesuaian |
| --- | --- | --- | --- | --- | --- | --- |
| Cek kesehatan server | `GET /api/v1/health` | — | `200 OK` `{"status":"ok","db":"connected"}` | `lib/api.ts:77`, `App.tsx:108` | `main.rs:88, 126-129` | Cocok |
| Daftar divisi & jumlah approval | `GET /api/v1/divisions` | — | `200 OK` `Division[]` (+ `pending_approvals_count`) | `lib/api.ts:80`, `types/api.ts:20-27` | `main.rs:100, 326-343`, `models.rs:190-194` | Cocok |
| Buat divisi | `POST /api/v1/divisions` | `{"name":"...","monthly_budget_usd":100,"is_active":true}` | `200 OK` `DivisionResponse` | `lib/api.ts:81-85`, `DivisionSidebar.tsx:60-64` | `main.rs:100, 345-364` | Cocok (error ditelan di `App.tsx:263-265`) |
| Daftar agen per divisi | `GET /api/v1/agents?division_id=:id` | Query `division_id` (UUID) | `200 OK` `Agent[]` | `lib/api.ts:110-113`, `App.tsx:173` | `main.rs:101, 371-383` | Cocok |
| Buat / ubah agen | `POST /api/v1/agents`, `PATCH /api/v1/agents/:id` | `division_id`, `name`, `role`, `system_prompt`, `primary_provider_id`, `allowed_tools[]` | `200 OK` `Agent` | `lib/api.ts:114-123`, `AgentsView.tsx:200-226` | `main.rs:101-102, 392-446`, `models.rs:145-171` | Sebagian cocok — clear field `null` terpengaruh `Option<Option<T>>` BE |
| Daftar pesan / tugas divisi | `GET /api/v1/divisions/:id/messages` | — | `200 OK` `ChatMessageTask[]` (`queued \| running \| waiting_approval \| approved \| rejected \| failed`) | `lib/api.ts:126-127`, `types/api.ts:136-146` | `main.rs:103, 468-500`, `models.rs:218-228` | Cocok |
| Kirim perintah | `POST /api/v1/divisions/:id/commands` | `{"agent_id":"uuid","instruction":"...","input_payload":{}}` | `200 OK` `Task` (`400` jika agen nonaktif / `input_payload` bukan object) | `lib/api.ts:128-132`, `GroupChatView.tsx:194-198`, `App.tsx:268-283` | `main.rs:104, 502-520`, `models.rs:197-202` | **Perlu perbaikan**: tipe return FE salah (`ChatMessageTask` vs `Task`), agen nonaktif masih bisa dipilih, JSON non-object lolos validasi FE |
| Aksi persetujuan / revisi / tolak | `POST /api/v1/tasks/:id/action` | `{"action":"approve\|revise\|reject","feedback":"..."}` (`feedback` wajib saat `revise`) | `200 OK` `Task`; `400` jika revisi tanpa feedback; `409` jika bukan `waiting_approval` / `next_agent` nonaktif | `lib/api.ts:133-137`, `GroupChatView.tsx:207-218, 570-652`, `App.tsx:285-311` | `main.rs:105, 522-583`, `models.rs:205-208` | Cocok secara payload; **berisiko** di UI (klik ganda & error ditelan sehingga catatan revisi hilang) |
| Daftar & unduh / pratinjau artefak | `GET /api/v1/tasks/:task_id/artifacts` & `GET /api/v1/tasks/:task_id/artifacts/*filename` | — | `200 OK` `TaskArtifact[]` (`download_url`: `/api/v1/tasks/{id}/artifacts/{path}`) & stream file | `lib/api.ts:161-178`, `App.tsx:129-157`, `GroupChatView.tsx:100-153, 371-494` | `main.rs:106-110, 621-716` | Cocok secara URL; **masalah performa** N+1 polling tiap 4 detik (`App.tsx:246`) |
| Kelola provider & tes LLM | `GET/POST /api/v1/providers`, `PATCH/DELETE /api/v1/providers/:id`, `POST /api/v1/test-llm` | Provider config / `{"provider_id","system_prompt","prompt"}` | `200 OK` (`204` untuk `DELETE`), `409` jika provider dipakai agen | `lib/api.ts:88-107`, `ProvidersView.tsx:76-166` | `main.rs:89-94, 197-314` | Cocok (tanpa konfirmasi hapus & `testProviderId` bisa stale) |
| Daftar tools bawaan | `GET /api/v1/tools` | — | `200 OK` `AvailableTool[]` (7 built-in tools) | `lib/api.ts:143-150`, `mockStore.ts:22-51` | `main.rs:95, 131-133`, `shared/src/tools.rs:9-38` | Cocok (agen demo memakai nama tool fiktif) |
| Ringkasan biaya (FinOps) | `GET /api/v1/usage/summary` | — | `200 OK` `UsageSummary` | `lib/api.ts:140`, `FinOpsView.tsx:11-149` | `main.rs:111, 600-619`, `models.rs:230-244` | Cocok |
| Pengaturan notifikasi HP | `GET /api/v1/settings`, `PUT /api/v1/settings` | FE mengirim `notification_webhook_url`; BE mengharuskan `notify_webhook_url` | `200 OK` `SettingsResponse` (aktual di live: **400 `"unknown setting"`**) | `lib/api.ts:153-158`, `types/api.ts:178-188`, `NotificationsModal.tsx:31, 41-47, 109-125` | `main.rs:96-99`, `settings.rs:7-13, 66-74` | **TIDAK COCOK (P0 — Breaking)** |

---

## 5. Tiga Temuan Bug Teratas (Format Sprint 1)

### FE-01 — Kehilangan Data Input saat Request Gagal & Proteksi Klik Ganda Tidak Utuh pada Aksi Persetujuan
- **Prioritas**: `P0` (Kritis)
- **Bukti**:
  - `frontend/src/App.tsx:254-354`: `handleCreateDivision`, `handleSendCommand`, `handleTaskAction`, `handleCreateAgent`, `handleUpdateAgent`, dan `handleCreateProvider` menangkap error di `catch` untuk menampilkan toast tetapi **tidak me-rethrow error** (berbeda dengan `handleUpdateProvider:371` & `handleSaveNotifications:427`).
  - `frontend/src/components/GroupChatView.tsx:194-201, 210-214`: Karena promise selalu resolve, `setInstruction('')`, `setPayloadText('{}')`, `setShowPayload(false)`, dan `setFeedbackDraft('')` tetap dieksekusi saat API gagal. Hal sama terjadi pada form divisi (`DivisionSidebar.tsx:60-67`), agen (`AgentsView.tsx:200-227`), dan provider (`ProvidersView.tsx:98-104`).
  - `frontend/src/components/GroupChatView.tsx:86-89, 207-218`: `actionBusy` hanya menyimpan 1 object `{ taskId, action } | null` tanpa guard awal; klik ganda cepat atau aksi paralel pada 2 tugas menimpa state busy tugas pertama dan membuka kembali tombol saat request masih *in-flight*.
  - `frontend/src/components/GroupChatView.tsx:181-190, 681-708`: Agen `is_active: false` tetap bisa dipilih (ditolak BE `400` di `main.rs:511`) dan JSON non-object lolos validasi FE (ditolak BE `400` di `main.rs:507`).
- **Dampak**: Kehilangan prompt panjang, catatan revisi, dan konfigurasi agen saat gagal jaringan/validasi; risiko pengiriman ganda `POST /tasks/:id/action`.
- **Acceptance Criteria**:
  1. Saat mutasi mengembalikan HTTP 400/500 atau gagal jaringan, toast error tampil namun input pengguna dan form tetap utuh.
  2. Tombol `Setujui`/`Revisi`/`Tolak` terkunci per-`taskId` dengan guard awal sehingga klik ganda hanya mengirim tepat 1 request.
  3. Agen nonaktif tidak dapat dipilih untuk dikirim perintah, dan `input_payload` memvalidasi plain JSON object.

### FE-02 — Ketidakcocokan Kontrak Field `/api/v1/settings` Menyebabkan HTTP 400 Permanen
- **Prioritas**: `P0` (Kritis)
- **Bukti**:
  - Backend `backend/crates/core-api/src/settings.rs:8-13, 66-74` mengembalikan `telegram_bot_token` (masked), `has_telegram_bot_token`, `telegram_chat_id`, `notify_webhook_url` dan menolak key lain dengan `400 "unknown setting"`.
  - Frontend `frontend/src/types/api.ts:178-188` dan `frontend/src/components/NotificationsModal.tsx:31, 41-47, 109-125` membaca `telegram_bot_token_masked` & `notification_webhook_url` dan selalu mengirim `notification_webhook_url`.
  - `frontend/src/lib/mockStore.ts:87-91, 515-531` meniru field FE yang salah sehingga bug tidak terlihat di Mode Demo.
- **Dampak**: Pengaturan Notifikasi HP selalu gagal (`400`) saat disimpan di Live Server dan nilai tersimpan tidak muncul saat modal dibuka.
- **Acceptance Criteria**:
  1. `GET /api/v1/settings` memetakan `telegram_bot_token` (atau `has_telegram_bot_token`) dan `notify_webhook_url` ke form modal.
  2. `PUT /api/v1/settings` hanya mengirim `telegram_chat_id`, `notify_webhook_url`, dan opsional `telegram_bot_token`, serta menerima `200 OK`.
  3. `mockStore.ts` memakai kontrak field yang sama dengan backend.

### FE-03 — N+1 Polling Storm Artefak & Inkonsistensi State saat Ubah Alamat API / Offline / Mode Demo
- **Prioritas**: `P1` (Tinggi)
- **Bukti**:
  - `frontend/src/App.tsx:129-157, 234-252`: Auto-polling 4 detik memanggil `GET /tasks/:task_id/artifacts` paralel untuk semua pesan `waiting_approval | approved | rejected | failed` tanpa cache/diffing; error polling diabaikan (`catch {}` baris 247-249).
  - `frontend/src/App.tsx:124-126, 490-494` & `frontend/src/lib/api.ts:32-35`: State lama/demo tidak dibersihkan saat ganti URL API ke server offline; `apiBaseUrlState` tidak dinormalisasi (trailing slash / input kosong).
  - `frontend/src/App.tsx:531-557` vs `frontend/src/components/DivisionSidebar.tsx:92-113`: Header tetap menampilkan LED merah `Server Mati` saat Mode Demo aktif.
- **Dampak**: Beban request berlebih ke backend saat riwayat tugas membesar; operator sulit membedakan data demo vs data live saat server offline.
- **Acceptance Criteria**:
  1. Artefak untuk tugas berstatus terminal (`approved`/`rejected`/`failed`) di-cache dan tidak di-fetch ulang setiap 4 detik.
  2. Kegagalan polling beruntun mengubah `healthStatus` menjadi `offline` dan menampilkan banner peringatan.
  3. Perubahan alamat API menormalisasi URL, membersihkan data lama jika server baru offline, dan header menyinkronkan status `Mode Demo`.

---

## 6. Klasifikasi Prioritas Seluruh Temuan (P0 / P1 / P2 / P3)

| Prioritas | Ringkasan Temuan & Bukti Kode |
| --- | --- |
| **P0 (Kritis)** | 1. **FE-01**: Swallowed error pada mutasi `App.tsx:254-354` (kehilangan input) + lock `actionBusy` tunggal tanpa guard (`GroupChatView.tsx:207-218`) + agen nonaktif/JSON non-object lolos FE.<br>2. **FE-02**: Ketidakcocokan kontrak `/api/v1/settings` (`notification_webhook_url` vs `notify_webhook_url`, `telegram_bot_token_masked` vs `telegram_bot_token`) → HTTP 400 permanen. |
| **P1 (Tinggi)** | 1. **FE-03**: N+1 polling artefak tiap 4 detik + error polling diabaikan + stale state saat ganti URL API/offline + inkonsistensi indikator Demo di header.<br>2. **Lintas FE–BE**: Clear field opsional ke `null` (`AgentsView.tsx:206-209`, `ProvidersView.tsx:135`) tidak terhapus di DB karena `Option<Option<T>>` tanpa `double_option` di `models.rs:126-127, 166-169`.<br>3. **Keamanan UX**: Hapus Provider (`ProvidersView.tsx:436-443`) tanpa dialog konfirmasi & tanpa loading state. |
| **P2 (Menengah)** | 1. Tidak ada automated test suite FE (unit/component/contract test) di `package.json`.<br>2. `ProvidersView.tsx:69, 640`: `testProviderId` stale saat provider terpilih dihapus.<br>3. `AgentsView.tsx:632-658`: Switch `is_active` pada kartu agen tanpa state busy.<br>4. `index.html:5`: `maximum-scale=1.0, user-scalable=no` menghambat aksesibilitas zoom (WCAG 2.1 SC 1.4.4).<br>5. Modal (`NotificationsModal`, `previewModal`) belum mendukung tombol `Escape` dan *focus trap*.<br>6. `App.tsx:668`: Statistik hero `Agen aktif` menampilkan `agents.length` (termasuk agen nonaktif). |
| **P3 (Rendah)** | 1. `lib/api.ts:128`: Tipe return `sendCommand` ditulis `ChatMessageTask` padahal BE mengembalikan `Task`.<br>2. `App.tsx:81-83`: `setTimeout` toast tidak dibersihkan saat unmount/toast beruntun.<br>3. `mockStore.ts`: Revisi demo macet di `queued`, angka FinOps statis, 6 tool demo fiktif, video demo URL eksternal.<br>4. Tombol `Log Eksekusi` (`GroupChatView.tsx:512`) & tombol menu (`DivisionSidebar.tsx:308`) belum eksplisit `type="button"`. |

---

## 7. Klasifikasi Status Fitur (Berfungsi / Rusak / Belum Selesai / Masih Dummy)

- **Berfungsi secara kontrak & kode (butuh verifikasi browser)**: Landing Page & navigasi `/app`, baca & buat Divisi, CRUD & 5 Resep Agen + checklist `allowed_tools`, tambah/rotasi key Provider & konsol `POST /test-llm`, feed Ruang Chat + log eksekusi + pratinjau/unduh artefak, FinOps (`GET /usage/summary`), switch tema Terang/Gelap + PWA manifest.
- **Rusak (terbukti dari kode)**: Simpan & baca Notifikasi HP di Live Server (**FE-02**); reset form & kehilangan input saat request gagal (**FE-01**); kirim perintah ke agen nonaktif & JSON payload non-object (**FE-01**); clear field opsional ke `null` lintas FE–BE; indikator status header saat Mode Demo & deteksi offline saat polling (**FE-03**).
- **Belum Selesai**: Lock approval per-`taskId`, konfirmasi hapus Provider, loading state toggle `is_active` kartu agen, validasi cron & URL server API, CRUD lanjutan (edit/hapus divisi, hapus agen, batal tugas berjalan), paginasi/filter riwayat chat, autentikasi/RBAC, aksesibilitas modal & zoom mobile, serta test harness FE.
- **Masih Dummy / Mock**: Seluruh data `mockStore.ts` (in-memory, angka FinOps hardcoded, perintah demo langsung `waiting_approval`, revisi demo macet di `queued`, tool agen demo fiktif, video demo eksternal MDN) dan kartu ilustrasi statis di `LandingPage.tsx`.

---

## 8. Matriks Audit Seluruh Halaman, Tombol, dan Form

| Halaman / Komponen | Elemen Utama | Status & Temuan Utama |
| --- | --- | --- |
| **LandingPage** (`/`) | Navbar, hamburger mobile, Hero CTA, FAQ accordion, Final CTA & Footer | Berfungsi secara kode; cek scroll mobile `.landing` di dalam `#root { overflow: hidden }` |
| **App Shell** (`/app`) | Header, Top Status Pill, Offline Strip, Hero Stats, Bottom Mobile Nav, Toast | LED header `Server Mati` saat Demo (**FE-03**); `Agen aktif` hitung semua agen; risiko header sempit ≤375px |
| **DivisionSidebar** | Drawer mobile, Pengaturan Server API, Toggle Demo/Live, Form Tambah Divisi, Daftar Divisi, Menu 4 Modul | URL API tidak dinormalisasi/divalidasi; state lama tidak dibersihkan saat offline; form divisi ter-reset saat error |
| **GroupChatView** | Utility bar, Feed pesan, Artefak (Video/Gambar/Kode + Modal + Unduh), Log Eksekusi, Approval Deck, Command Deck | **FE-01** (hilang input, lock klik ganda, agen nonaktif, JSON non-object) & **FE-03** (N+1 artefak) |
| **AgentsView** | Empty state CTA, 5 Resep Agen 1-Klik, Form Buat/Edit Agen, Checklist Tools, Switch Aktif/Nonaktif | Form ter-reset & system prompt hilang saat gagal; switch kartu tanpa busy state; clear `null` lintas BE |
| **ProvidersView** | Form Tambah Provider, Kartu Provider (Hapus, Ganti API Key inline), Konsol Tes Koneksi AI (`/test-llm`) | Form tambah ter-reset saat gagal; Hapus tanpa konfirmasi; `testProviderId` bisa stale; `PATCH` key sudah benar re-throw |
| **FinOpsView** | Tombol Segarkan, 3 Kartu KPI, Progress Bar Anggaran per Divisi | Berfungsi secara kode; di Mode Demo angka statis/dummy |
| **NotificationsModal** | Telegram Bot Token (+ show/hide), Chat ID, Webhook URL, Simpan/Batal | **FE-02** — gagal HTTP 400 di Live Server karena mismatch nama field |

---

## 9. Kendala, Dependensi & Kesiapan Pengembangan Berikutnya

### Kendala & Dependensi
1. **Verifikasi Browser (`BLOCKED`)**: Membutuhkan Chrome remote debugging aktif (`chrome://inspect/#remote-debugging`) untuk pengujian visual desktop & HP (360×800 / 390×844).
2. **Integrasi Live E2E (`BLOCKED`)**: Bergantung pada selesainya audit BE (Codex) dan ketersediaan instance API + database uji kosong terpisah.
3. **Dependensi Lintas Jalur BE**: Sinkronisasi kontrak `PatchAgent`/`PatchProvider` (`Option<Option<T>>` / `double_option`) dan potensi endpoint batch artefak agar polling tidak N+1.

### Kesiapan Menuju AI Workforce Platform
1. Tambah **test harness FE** (Vitest + React Testing Library + contract test) ke pipeline CI.
2. Refactor `App.tsx` (780 baris) ke layer data-fetching dengan cache/retry serta migrasi polling ke SSE/WebSocket untuk multi-worker.
3. Tambah **autentikasi, `Authorization` header, penanganan `401/403`, dan RBAC** pada aksi persetujuan & pengelolaan API key.
4. Lengkapi fitur orkestrasi: paginasi/pencarian feed, pembatalan tugas, visualisasi chaining agen, dan validator cron.

---

## 10. Rekomendasi Perbaikan & Perubahan Terkecil untuk Sprint Berikutnya

### Satu Rekomendasi Perubahan Terkecil (Fokus Sprint 2 Awal)
Perbaiki kontrak `/api/v1/settings` dan propagasi error + lock aksi per-tugas pada alur perintah & persetujuan (hanya menyentuh `frontend/src/types/api.ts`, `frontend/src/components/NotificationsModal.tsx`, `frontend/src/lib/mockStore.ts`, `frontend/src/App.tsx`, dan `frontend/src/components/GroupChatView.tsx`, tanpa mengubah kontrak backend maupun menambah dependensi):
1. Selaraskan field settings FE & `mockStore.ts` ke `notify_webhook_url` dan `telegram_bot_token` (`has_telegram_bot_token`).
2. Re-throw error dari handler mutasi di `App.tsx` agar input form tidak hilang saat gagal.
3. Ubah `actionBusy` di `GroupChatView.tsx` menjadi `Record<string, TaskActionType>` dengan guard awal, validasi plain JSON object untuk `input_payload`, dan nonaktifkan pemilihan agen `is_active: false`.

### Rekomendasi Lanjutan (Berurutan)
1. Cache artefak per `task_id` untuk status terminal + deteksi kegagalan polling + sinkronisasi status Demo/Offline di header (**FE-03**).
2. Tambah konfirmasi hapus Provider, busy state switch Agen, perbaikan stale `testProviderId`, dan perbaikan aksesibilitas (`viewport` zoom & `Escape` modal).
3. Sepakati dengan jalur BE penanganan `null` pada `PATCH /agents/:id` & `PATCH /providers/:id`.
