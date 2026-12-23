# AI Content Factory — Dokumentasi Frontend

Dokumen ini merangkum implementasi antarmuka **AI Content Factory** pada branch `feature/content-factory-frontend` (berbasis `origin/sprint2/frontend` `526379f`, yang telah mengintegrasikan seluruh pekerjaan Frontend Sprint 2 `S2-05..S2-10` dan `integration/sprint-2` `06d4080`).

---

## 1. Arsitektur & Integrasi Layout 3 Kolom

Seluruh halaman AI Content Factory menggunakan sistem desain **Chalk & Graphite (Variant 1 · 3-Column Command Workspace)** yang sudah ada:
- **Kolom Kiri (`DivisionSidebar.tsx`):** Menambahkan grup menu **AI CONTENT FACTORY** dengan **Integrasi Akun** pada posisi teratas agar pengguna dapat menyiapkan credential terlebih dahulu sebelum memproduksi konten.
- **Kolom Tengah (`App.tsx`):** Memuat sub-navigasi responsif 5 halaman AI Content Factory serta tampilan aktif masing-masing modul.
- **Kolom Kanan (`ContextRail.tsx`):** Menampilkan kartu ringkas kesiapan **AI Content Factory** (mode Live/Demo, jumlah akun terhubung, jumlah pipeline aktif, jumlah konten menunggu approval, dan pintasan cepat) tanpa menghapus konteks divisi & FinOps existing.
- **Mobile & Desktop:** Bottom bar mobile menyediakan akses langsung **Factory**, sementara sub-navigasi horizontal di atas konten memudahkan perpindahan antar 5 halaman pada viewport kecil maupun lebar.

---

## 2. Daftar Halaman yang Dibangun

### Halaman 1 — Integrasi Akun (`frontend/src/components/content-factory/IntegrationsView.tsx`)
Menampilkan 10 kartu layanan dalam 4 kategori:
- **AI PROVIDER:** Google Gemini (`API Key`), Google Text-to-Speech (`OAuth 2.0`), ElevenLabs (`API Key`)
- **MEDIA PROVIDER:** Pexels (`API Key`), Pixabay (`API Key`)
- **CLOUD STORAGE:** Google Drive (`OAuth 2.0`)
- **SOCIAL MEDIA:** YouTube (`OAuth 2.0`), TikTok (`OAuth 2.0`), Instagram (`OAuth 2.0`), Facebook (`OAuth 2.0`)

Setiap kartu memuat:
- Logo vektor layanan (`ServiceLogos.tsx`), status koneksi jujur, dan nama akun.
- Tombol **Hubungkan**, **Uji Koneksi**, **Hubungkan Ulang**, dan **Putuskan**.
- Panel **Petunjuk mendapatkan API** (dapat diperluas), **Link dokumentasi resmi**, daftar **Izin yang diperlukan**, **Status token** (metadata aman tanpa menampilkan secret), dan **Pesan kesalahan** ramah Bahasa Indonesia.

### Halaman 2 — Content Studio (`frontend/src/components/content-factory/ContentStudioView.tsx`)
Menyediakan seluruh 16 field formulir produksi:
Nama project, Kategori konten, Target audiens, Bahasa, Jumlah video, Durasi, Gaya narasi, Gaya visual, Jenis suara, Template video, Subtitle, Background music, Platform tujuan (YouTube/TikTok/Instagram/Facebook), Jadwal posting (`Asia/Jakarta`), Batas biaya (beserta estimasi otomatis dan pengaman over-budget), serta Mode approval.

### Halaman 3 — Production Monitor (`frontend/src/components/content-factory/ProductionMonitorView.tsx`)
Menampilkan alur berurutan 10 tahap produksi:
`Riset → Script → Storyboard → Visual → Voice Over → Assembly → Editing → Quality Control → Google Drive → Publishing`.
Setiap tahap menampilkan status, progress (`%` + bar), durasi, biaya jika tersedia, preview output, log aman (dapat dibuka/tutup), serta aksi **Retry** dan **Cancel**.

### Halaman 4 — Content Library (`frontend/src/components/content-factory/ContentLibraryView.tsx`)
Menampilkan kartu aset konten lengkap dengan thumbnail, judul, modal **Preview video**, naskah, caption, hashtag, status approval, **Link Google Drive**, **Link publikasi**, tombol **Download** paket metadata/naskah JSON, **Edit** (judul, naskah, caption, hashtag), serta **Setujui** dan **Tolak** (dengan catatan penolakan opsional).

### Halaman 5 — Content Calendar (`frontend/src/components/content-factory/ContentCalendarView.tsx`)
Menyediakan kalender penjadwalan konten **per akun** dan **per platform** (grid bulanan 7 kolom untuk desktop + daftar kronologis responsif untuk mobile), dialog **Jadwalkan Konten**, serta default timezone eksplisit **`Asia/Jakarta` (WIB · UTC+7)**.

---

## 3. Keamanan Credential & Pemisahan Mode Live vs Demo

1. **Nol penyimpanan secret di browser:** API Key hanya berada pada state memori sementara selama dialog `Hubungkan` terbuka, menggunakan input `type="password"`, dan langsung dikosongkan (`''`) setelah dikirim atau dialog ditutup. Tidak pernah ditulis ke `localStorage` maupun `sessionStorage`.
2. **Nol tampilan token / client secret:** Antarmuka hanya menampilkan metadata aman (`account_name`, `token_status`, `token_expires_at`, `last_latency_ms`). Client secret OAuth dikelola sepenuhnya di backend.
3. **Origin backend sah saja:** Seluruh permintaan live dikirim eksklusif melalui helper `request()` (`frontend/src/lib/api.ts`) ke origin `apiBaseUrl` backend aplikasi.
4. **Tidak ada status terhubung palsu:** Pada **Mode Live**, apabila endpoint backend `/api/v1/content-factory/*` belum tersedia (`404`/`501`/offline), seluruh 10 layanan ditampilkan jujur sebagai **Belum Terhubung** dengan banner `MODE LIVE · BACKEND BELUM TERSEDIA`. Data simulasi hanya muncul ketika pengguna secara eksplisit mengaktifkan **Mode Demo** (`DATA DEMO / SIMULASI`).

---

## 4. Kontrak Endpoint Backend yang Siap Disambungkan

Layer `frontend/src/lib/contentFactoryApi.ts` siap terhubung ke backend pada rute berikut (relatif terhadap `/api/v1`):

- `GET /content-factory/integrations`
- `POST /content-factory/integrations/{provider_id}/oauth/start`
- `POST /content-factory/integrations/{provider_id}/connect`
- `POST /content-factory/integrations/{provider_id}/test`
- `POST /content-factory/integrations/{provider_id}/disconnect`
- `GET /content-factory/jobs`
- `POST /content-factory/projects`
- `POST /content-factory/jobs/{job_id}/stages/{stage_key}/{retry|cancel}`
- `GET /content-factory/library`
- `PATCH /content-factory/library/{item_id}`
- `POST /content-factory/library/{item_id}/{approve|reject}`
- `GET /content-factory/calendar`
- `POST /content-factory/calendar`

---

## 5. Hasil Validasi Frontend

- `npm ci --no-audit --no-fund`: **PASS** (exit `0`)
- `npm test`: **PASS** — 3 file tes, **34/34 lulus** (`tests/contracts.test.ts`: 9, `tests/workspace.test.tsx`: 20, `tests/contentFactory.test.tsx`: 5)
- `npm run build` (`tsc -b && vite build` + PWA): **PASS** (exit `0`, `dist/index.html` & `dist/sw.js` terbangun bersih)
