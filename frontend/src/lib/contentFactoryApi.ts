import { ApiError, errorMessage, request } from './api';
import type {
  CalendarScheduleItem,
  ConnectIntegrationPayload,
  ContentFactorySnapshot,
  ContentLibraryItem,
  CreateCalendarSchedulePayload,
  IntegrationAccount,
  IntegrationProviderId,
  OAuthStartResponse,
  PipelineStage,
  PipelineStageKey,
  ProductionJob,
  StudioProjectInput,
  TestIntegrationResponse,
  UpdateLibraryItemPayload,
} from '../types/contentFactory';

export const DEFAULT_TIMEZONE = 'Asia/Jakarta';

export const PIPELINE_STAGE_DEFINITIONS: { key: PipelineStageKey; label: string }[] = [
  { key: 'riset', label: 'Riset' },
  { key: 'script', label: 'Script' },
  { key: 'storyboard', label: 'Storyboard' },
  { key: 'visual', label: 'Visual' },
  { key: 'voice_over', label: 'Voice Over' },
  { key: 'assembly', label: 'Assembly' },
  { key: 'editing', label: 'Editing' },
  { key: 'quality_control', label: 'Quality Control' },
  { key: 'google_drive', label: 'Google Drive' },
  { key: 'publishing', label: 'Publishing' },
];

type IntegrationCatalogEntry = Omit<
  IntegrationAccount,
  | 'status'
  | 'account_name'
  | 'token_status'
  | 'token_expires_at'
  | 'error_message'
  | 'last_checked_at'
  | 'last_latency_ms'
  | 'is_demo'
>;

export const INTEGRATION_CATALOG: IntegrationCatalogEntry[] = [
  {
    id: 'google_gemini',
    name: 'Google Gemini',
    category: 'ai_provider',
    auth_method: 'api_key',
    docs_url: 'https://ai.google.dev/gemini-api/docs/api-key',
    api_guide_steps: [
      'Buka Google AI Studio (aistudio.google.com) menggunakan akun Google Anda.',
      'Pilih menu "Get API key" lalu klik "Create API key" pada project Google Cloud yang diinginkan.',
      'Salin kunci API dan kirimkan melalui form Hubungkan di aplikasi ini agar disimpan terenkripsi di server.',
    ],
    required_permissions: [
      'Akses Generative Language API (riset topik, penulisan naskah, dan storyboard)',
      'Kuota billing/free-tier aktif pada Google AI Studio',
    ],
  },
  {
    id: 'google_tts',
    name: 'Google Text-to-Speech',
    category: 'ai_provider',
    auth_method: 'oauth',
    docs_url: 'https://cloud.google.com/text-to-speech/docs/before-you-begin',
    api_guide_steps: [
      'Aktifkan "Cloud Text-to-Speech API" pada Google Cloud Console.',
      'Konfigurasikan OAuth 2.0 Client di backend server (client secret hanya disimpan di backend, tidak di browser).',
      'Klik tombol Hubungkan untuk menyetujui akses OAuth akun Google Cloud Anda.',
    ],
    required_permissions: [
      'https://www.googleapis.com/auth/cloud-platform (sintesis suara Neural2/WaveNet)',
      'Project Google Cloud dengan Cloud Text-to-Speech API aktif',
    ],
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    category: 'ai_provider',
    auth_method: 'api_key',
    docs_url: 'https://elevenlabs.io/docs/api-reference/authentication',
    api_guide_steps: [
      'Masuk ke dasbor ElevenLabs lalu buka menu "Profile + API Key" di sudut kiri bawah.',
      'Buat API key khusus dengan izin Text-to-Speech dan Voices (Read).',
      'Tempel kunci pada form Hubungkan; backend akan menyimpannya secara terenkripsi tanpa menyimpannya di browser.',
    ],
    required_permissions: [
      'Text to Speech (Generate audio narasi)',
      'Voices: Read (memuat daftar karakter suara)',
    ],
  },
  {
    id: 'pexels',
    name: 'Pexels',
    category: 'media_provider',
    auth_method: 'api_key',
    docs_url: 'https://www.pexels.com/api/documentation/',
    api_guide_steps: [
      'Daftar atau masuk ke akun Pexels di pexels.com/api.',
      'Isi deskripsi penggunaan aplikasi dan ajukan pembuatan API Key gratis.',
      'Salin API Key Pexels ke form Hubungkan agar worker dapat mencari stok foto dan video B-roll.',
    ],
    required_permissions: [
      'Pencarian & unduh media stok foto/video berlisensi Pexels (Read-only)',
    ],
  },
  {
    id: 'pixabay',
    name: 'Pixabay',
    category: 'media_provider',
    auth_method: 'api_key',
    docs_url: 'https://pixabay.com/api/docs/',
    api_guide_steps: [
      'Masuk ke akun Pixabay lalu kunjungi halaman dokumentasi API Pixabay.',
      'Temukan bagian "Parameters" untuk melihat API key unik milik akun Anda.',
      'Masukkan API key melalui form Hubungkan untuk pencarian visual, klip video, dan musik latar.',
    ],
    required_permissions: [
      'Pencarian gambar & video stok Pixabay (Read-only)',
    ],
  },
  {
    id: 'google_drive',
    name: 'Google Drive',
    category: 'cloud_storage',
    auth_method: 'oauth',
    docs_url: 'https://developers.google.com/drive/api/guides/about-sdk',
    api_guide_steps: [
      'Pastikan Google Drive API telah diaktifkan pada Google Cloud Console dan OAuth Client dikonfigurasi di backend.',
      'Klik tombol Hubungkan untuk login aman menggunakan Google OAuth 2.0.',
      'Pilih folder tujuan arsip aset produksi setelah koneksi berhasil.',
    ],
    required_permissions: [
      'drive.file — membuat dan mengelola file hasil produksi yang dibuat aplikasi ini saja',
      'userinfo.email — menampilkan identitas akun Google yang terhubung',
    ],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    category: 'social_media',
    auth_method: 'oauth',
    docs_url: 'https://developers.google.com/youtube/v3/guides/authentication',
    api_guide_steps: [
      'Aktifkan YouTube Data API v3 pada Google Cloud Console yang terhubung ke backend.',
      'Klik tombol Hubungkan untuk otorisasi OAuth 2.0 dan pilih channel YouTube tujuan.',
      'Pastikan mode persetujuan aktif agar unggahan tidak terbit tanpa review.',
    ],
    required_permissions: [
      'youtube.upload — mengunggah video Shorts/reguler sebagai draft/terjadwal',
      'youtube.readonly — membaca nama channel dan status publikasi',
    ],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    category: 'social_media',
    auth_method: 'oauth',
    docs_url: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
    api_guide_steps: [
      'Daftarkan aplikasi di TikTok for Developers dan aktifkan produk Login Kit + Content Posting API.',
      'Pastikan Redirect URI backend terdaftar di dasbor TikTok Developers.',
      'Klik Hubungkan untuk memulai alur OAuth 2.0 TikTok secara aman.',
    ],
    required_permissions: [
      'user.info.basic — menampilkan nama akun TikTok',
      'video.upload / video.publish — mengirim draft atau menerbitkan video terjadwal',
    ],
  },
  {
    id: 'instagram',
    name: 'Instagram',
    category: 'social_media',
    auth_method: 'oauth',
    docs_url: 'https://developers.facebook.com/docs/instagram-platform',
    api_guide_steps: [
      'Pastikan akun Instagram bertipe Professional (Business/Creator) dan tertaut ke Facebook Page.',
      'Konfigurasikan Meta App ID & Secret di backend server (bukan di frontend).',
      'Klik Hubungkan untuk otorisasi OAuth Meta dan memilih akun Instagram.',
    ],
    required_permissions: [
      'instagram_basic — membaca profil akun Instagram profesional',
      'instagram_content_publish — menerbitkan Reels dan caption terjadwal',
      'pages_show_list — memilih halaman Meta yang tertaut',
    ],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    category: 'social_media',
    auth_method: 'oauth',
    docs_url: 'https://developers.facebook.com/docs/facebook-login',
    api_guide_steps: [
      'Siapkan Meta App dengan produk Facebook Login for Business di sisi backend.',
      'Pastikan akun Anda memiliki peran Admin pada Facebook Page tujuan.',
      'Klik Hubungkan untuk menyetujui izin halaman melalui Meta OAuth 2.0.',
    ],
    required_permissions: [
      'pages_manage_posts — menerbitkan video Reels/Feed ke Facebook Page',
      'pages_read_engagement — membaca status dan tautan publikasi',
      'pages_show_list — menampilkan daftar Facebook Page',
    ],
  },
];

export function createDisconnectedIntegrations(): IntegrationAccount[] {
  return INTEGRATION_CATALOG.map((item) => ({
    ...item,
    status: 'disconnected',
    account_name: null,
    token_status: null,
    token_expires_at: null,
    error_message: null,
    last_checked_at: null,
    last_latency_ms: null,
    is_demo: false,
  }));
}

function buildInitialDemoIntegrations(): IntegrationAccount[] {
  const now = '2026-12-23T07:30:00+07:00';
  return INTEGRATION_CATALOG.map((item) => {
    switch (item.id) {
      case 'google_gemini':
        return {
          ...item,
          status: 'connected',
          account_name: 'Demo AI Studio · Tim Konten',
          token_status: 'API Key tersimpan aman di server (Demo)',
          token_expires_at: null,
          error_message: null,
          last_checked_at: now,
          last_latency_ms: 142,
          is_demo: true,
        };
      case 'google_tts':
        return {
          ...item,
          status: 'connected',
          account_name: 'demo-tts@studio-konten.id',
          token_status: 'OAuth aktif · perpanjangan otomatis',
          token_expires_at: '2026-12-30T17:00:00+07:00',
          error_message: null,
          last_checked_at: now,
          last_latency_ms: 195,
          is_demo: true,
        };
      case 'pexels':
        return {
          ...item,
          status: 'connected',
          account_name: 'Pexels Demo Key',
          token_status: 'API Key aktif (Demo)',
          token_expires_at: null,
          error_message: null,
          last_checked_at: now,
          last_latency_ms: 118,
          is_demo: true,
        };
      case 'google_drive':
        return {
          ...item,
          status: 'connected',
          account_name: 'produksi@studio-demo.id (Folder: AI Content Factory)',
          token_status: 'OAuth aktif · berlaku hingga 29 Des 2026',
          token_expires_at: '2026-12-29T23:00:00+07:00',
          error_message: null,
          last_checked_at: now,
          last_latency_ms: 164,
          is_demo: true,
        };
      case 'youtube':
        return {
          ...item,
          status: 'connected',
          account_name: 'Kanal Edukasi AI ID (Demo)',
          token_status: 'OAuth aktif · berlaku hingga 28 Des 2026',
          token_expires_at: '2026-12-28T20:00:00+07:00',
          error_message: null,
          last_checked_at: now,
          last_latency_ms: 210,
          is_demo: true,
        };
      case 'tiktok':
        return {
          ...item,
          status: 'expired',
          account_name: '@edukasikonten.demo',
          token_status: 'Token OAuth kedaluwarsa — klik Hubungkan Ulang',
          token_expires_at: '2026-12-21T09:00:00+07:00',
          error_message: 'Sesi OAuth TikTok telah berakhir. Silakan klik "Hubungkan Ulang" untuk memperbarui izin publikasi.',
          last_checked_at: now,
          last_latency_ms: null,
          is_demo: true,
        };
      default:
        return {
          ...item,
          status: 'disconnected',
          account_name: null,
          token_status: null,
          token_expires_at: null,
          error_message: null,
          last_checked_at: null,
          last_latency_ms: null,
          is_demo: true,
        };
    }
  });
}

function buildInitialDemoJobs(): ProductionJob[] {
  return [
    {
      id: 'cf-job-demo-1',
      project_name: 'Seri Tips Produktivitas AI 2026',
      category: 'Edukasi',
      platforms: ['youtube', 'tiktok', 'instagram'],
      video_count: 3,
      cost_limit_usd: 2.5,
      total_cost_usd: 0.42,
      approval_mode: 'before_publish',
      created_at: '2026-12-23T06:45:00+07:00',
      timezone: DEFAULT_TIMEZONE,
      is_demo: true,
      stages: [
        {
          key: 'riset',
          label: 'Riset',
          status: 'completed',
          progress: 100,
          duration_seconds: 18,
          cost_usd: 0.04,
          preview: '3 sudut tren ditemukan: otomatisasi rapat, ringkasan dokumen, dan alur konten harian.',
          safe_logs: [
            '[06:45:04 WIB] Memulai riset kata kunci audiens Indonesia (target 22-35 th).',
            '[06:45:22 WIB] 3 topik tervalidasi tanpa data sensitif.',
          ],
        },
        {
          key: 'script',
          label: 'Script',
          status: 'completed',
          progress: 100,
          duration_seconds: 24,
          cost_usd: 0.08,
          preview: 'Hook 3 detik + 3 poin praktis + CTA simpan video (durasi target 45 detik).',
          safe_logs: [
            '[06:45:25 WIB] Menyusun naskah Bahasa Indonesia gaya informatif ringkas.',
            '[06:45:49 WIB] Naskah lulus pemeriksaan panjang baca 115 kata.',
          ],
        },
        {
          key: 'storyboard',
          label: 'Storyboard',
          status: 'completed',
          progress: 100,
          duration_seconds: 15,
          cost_usd: 0.05,
          preview: '6 adegan vertikal 9:16 lengkap dengan transisi teks dan kata kunci B-roll.',
          safe_logs: ['[06:46:04 WIB] Storyboard 6 scene selesai dibuat.'],
        },
        {
          key: 'visual',
          label: 'Visual',
          status: 'completed',
          progress: 100,
          duration_seconds: 31,
          cost_usd: 0.02,
          preview: '6 klip B-roll 1080x1920 diambil dari Pexels (lisensi aman).',
          safe_logs: [
            '[06:46:10 WIB] Mengunduh klip stok vertikal dari Pexels.',
            '[06:46:41 WIB] Validasi resolusi 1080x1920 selesai.',
          ],
        },
        {
          key: 'voice_over',
          label: 'Voice Over',
          status: 'completed',
          progress: 100,
          duration_seconds: 19,
          cost_usd: 0.11,
          preview: 'Audio narasi id-ID Neural2 berdurasi 44.2 detik (-16 LUFS).',
          safe_logs: ['[06:47:00 WIB] Sintesis suara selesai via Google TTS (Demo).'],
        },
        {
          key: 'assembly',
          label: 'Assembly',
          status: 'completed',
          progress: 100,
          duration_seconds: 42,
          cost_usd: 0.03,
          preview: 'Sinkronisasi klip visual, audio narasi, dan musik latar Lo-Fi (-24 dB).',
          safe_logs: ['[06:47:42 WIB] Assembly timeline FFmpeg selesai.'],
        },
        {
          key: 'editing',
          label: 'Editing',
          status: 'running',
          progress: 68,
          duration_seconds: 27,
          cost_usd: 0.05,
          preview: 'Merender subtitle kata-per-kata dengan kontras tinggi dan safe-zone Reels/TikTok.',
          safe_logs: [
            '[06:47:45 WIB] Menerapkan template Vertikal 9:16 Reels/Shorts.',
            '[06:48:12 WIB] Render subtitle 68% selesai.',
          ],
        },
        {
          key: 'quality_control',
          label: 'Quality Control',
          status: 'pending',
          progress: 0,
          duration_seconds: null,
          cost_usd: 0.04,
          preview: 'Menunggu tahap Editing selesai untuk verifikasi audio, subtitle, dan durasi.',
          safe_logs: ['Menunggu tahap sebelumnya.'],
        },
        {
          key: 'google_drive',
          label: 'Google Drive',
          status: 'pending',
          progress: 0,
          duration_seconds: null,
          cost_usd: 0,
          preview: 'Akan diunggah otomatis ke folder AI Content Factory/2026-12.',
          safe_logs: ['Menunggu kelulusan Quality Control.'],
        },
        {
          key: 'publishing',
          label: 'Publishing',
          status: 'waiting_approval',
          progress: 0,
          duration_seconds: null,
          cost_usd: 0,
          preview: 'Menahan publikasi ke YouTube, TikTok, dan Instagram hingga disetujui pengguna.',
          safe_logs: ['Mode approval: Persetujuan Sebelum Publikasi aktif.'],
        },
      ],
    },
  ];
}

function buildInitialDemoLibrary(): ContentLibraryItem[] {
  return [
    {
      id: 'cf-item-demo-1',
      job_id: 'cf-job-demo-1',
      title: '3 Cara Menghemat 2 Jam Sehari dengan Asisten AI',
      category: 'Edukasi',
      duration_seconds: 45,
      aspect_ratio: '9:16',
      thumbnail_accent: '#0f766e',
      thumbnail_label: 'SHORTS · 00:45',
      video_preview_url: null,
      script:
        'Masih sering habis waktu merangkum catatan rapat? Ini tiga langkah sederhana memakai AI secara aman: pertama, buat ringkasan poin keputusan dalam 30 detik; kedua, ubah menjadi daftar tugas tim; ketiga, selalu tinjau ulang sebelum dikirim ke klien.',
      caption:
        'Tiga langkah praktis agar pekerjaan harian lebih rapi tanpa kehilangan kendali manusia. Simpan video ini untuk dicoba minggu ini!',
      hashtags: ['#ProduktivitasAI', '#TipsKerja', '#KontenEdukasi', '#AIIndonesia'],
      approval_status: 'waiting_approval',
      rejection_note: null,
      drive_url: 'https://drive.google.com/drive/folders/demo-content-factory-01',
      published_links: [],
      platforms: ['youtube', 'tiktok', 'instagram'],
      created_at: '2026-12-23T06:50:00+07:00',
      updated_at: '2026-12-23T07:10:00+07:00',
      is_demo: true,
    },
    {
      id: 'cf-item-demo-2',
      job_id: 'cf-job-demo-1',
      title: 'Checklist Aman Sebelum Mempublikasikan Konten Otomatis',
      category: 'Bisnis & FinOps',
      duration_seconds: 60,
      aspect_ratio: '9:16',
      thumbnail_accent: '#15803d',
      thumbnail_label: 'REELS · 01:00',
      video_preview_url: null,
      script:
        'Otomatisasi konten bukan berarti lepas kontrol. Pastikan empat hal sebelum terbit: verifikasi fakta, cek hak cipta visual, pantau batas biaya API, dan aktifkan persetujuan manual untuk publikasi.',
      caption:
        'Kontrol biaya dan kualitas adalah kunci konsistensi konten jangka panjang. Bagaimana alur review di tim kamu?',
      hashtags: ['#ContentFactory', '#CreatorWorkflow', '#FinOps', '#DigitalMarketing'],
      approval_status: 'approved',
      rejection_note: null,
      drive_url: 'https://drive.google.com/drive/folders/demo-content-factory-02',
      published_links: [
        {
          platform: 'youtube',
          account_name: 'Kanal Edukasi AI ID (Demo)',
          url: 'https://youtube.com/shorts/demo-checklist-ai',
          published_at: '2026-12-22T19:00:00+07:00',
        },
      ],
      platforms: ['youtube', 'instagram'],
      created_at: '2026-12-22T15:00:00+07:00',
      updated_at: '2026-12-22T19:05:00+07:00',
      is_demo: true,
    },
  ];
}

function buildInitialDemoCalendar(): CalendarScheduleItem[] {
  return [
    {
      id: 'cf-cal-demo-1',
      content_id: 'cf-item-demo-1',
      content_title: '3 Cara Menghemat 2 Jam Sehari dengan Asisten AI',
      platform: 'youtube',
      account_name: 'Kanal Edukasi AI ID (Demo)',
      scheduled_at: '2026-12-24T19:00:00+07:00',
      timezone: DEFAULT_TIMEZONE,
      status: 'waiting_approval',
      is_demo: true,
    },
    {
      id: 'cf-cal-demo-2',
      content_id: 'cf-item-demo-1',
      content_title: '3 Cara Menghemat 2 Jam Sehari dengan Asisten AI',
      platform: 'tiktok',
      account_name: '@edukasikonten.demo',
      scheduled_at: '2026-12-25T12:30:00+07:00',
      timezone: DEFAULT_TIMEZONE,
      status: 'waiting_approval',
      is_demo: true,
    },
    {
      id: 'cf-cal-demo-3',
      content_id: 'cf-item-demo-2',
      content_title: 'Checklist Aman Sebelum Mempublikasikan Konten Otomatis',
      platform: 'youtube',
      account_name: 'Kanal Edukasi AI ID (Demo)',
      scheduled_at: '2026-12-22T19:00:00+07:00',
      timezone: DEFAULT_TIMEZONE,
      status: 'published',
      is_demo: true,
    },
    {
      id: 'cf-cal-demo-4',
      content_id: 'cf-item-demo-2',
      content_title: 'Checklist Aman Sebelum Mempublikasikan Konten Otomatis',
      platform: 'instagram',
      account_name: '@studioai.demo',
      scheduled_at: '2026-12-26T20:00:00+07:00',
      timezone: DEFAULT_TIMEZONE,
      status: 'scheduled',
      is_demo: true,
    },
  ];
}

let demoIntegrations: IntegrationAccount[] = buildInitialDemoIntegrations();
let demoJobs: ProductionJob[] = buildInitialDemoJobs();
let demoLibrary: ContentLibraryItem[] = buildInitialDemoLibrary();
let demoCalendar: CalendarScheduleItem[] = buildInitialDemoCalendar();

export function resetContentFactoryDemoState(): void {
  demoIntegrations = buildInitialDemoIntegrations();
  demoJobs = buildInitialDemoJobs();
  demoLibrary = buildInitialDemoLibrary();
  demoCalendar = buildInitialDemoCalendar();
}

function estimateStageCost(input: StudioProjectInput): number {
  const basePerVideo = input.duration_seconds <= 30 ? 0.14 : input.duration_seconds <= 60 ? 0.24 : 0.38;
  return Number((basePerVideo * input.video_count).toFixed(2));
}

export function estimateStudioCostUsd(input: Pick<StudioProjectInput, 'video_count' | 'duration_seconds' | 'voice_type'>): number {
  const voiceFactor = input.voice_type.toLowerCase().includes('elevenlabs') ? 1.45 : 1;
  const base = input.duration_seconds <= 30 ? 0.12 : input.duration_seconds <= 60 ? 0.22 : 0.36;
  return Number((base * voiceFactor * Math.max(1, input.video_count)).toFixed(2));
}

function isEndpointMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405 || error.status === 501);
}

export function formatJakartaDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: DEFAULT_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso)) + ' WIB';
  } catch {
    return iso;
  }
}

export function getJakartaDateParts(iso: string): { year: number; month: number; day: number; time: string } {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    time: `${get('hour')}:${get('minute')}`,
  };
}

export const contentFactoryService = {
  async loadSnapshot(demoMode: boolean): Promise<ContentFactorySnapshot> {
    if (demoMode) {
      return {
        source: {
          mode: 'demo',
          live_backend_available: false,
          notice: 'Mode Demo aktif. Data akun, produksi, dan jadwal bersifat simulasi lokal dan tidak terhubung ke layanan eksternal nyata.',
        },
        integrations: demoIntegrations.map((i) => ({ ...i })),
        jobs: demoJobs.map((j) => ({ ...j, stages: j.stages.map((s) => ({ ...s, safe_logs: [...s.safe_logs] })) })),
        library: demoLibrary.map((item) => ({ ...item, hashtags: [...item.hashtags], published_links: [...item.published_links] })),
        calendar: demoCalendar.map((c) => ({ ...c })),
      };
    }

    try {
      const [integrations, jobs, library, calendar] = await Promise.all([
        request<IntegrationAccount[]>('/content-factory/integrations'),
        request<ProductionJob[]>('/content-factory/jobs'),
        request<ContentLibraryItem[]>('/content-factory/library'),
        request<CalendarScheduleItem[]>('/content-factory/calendar'),
      ]);
      // Merge server statuses onto known catalog so all 10 required cards remain visible and honest
      const byId = new Map(integrations.map((item) => [item.id, item]));
      const merged = INTEGRATION_CATALOG.map((base) => {
        const live = byId.get(base.id);
        return live
          ? { ...base, ...live, is_demo: false }
          : {
              ...base,
              status: 'disconnected' as const,
              account_name: null,
              token_status: null,
              token_expires_at: null,
              error_message: null,
              last_checked_at: null,
              last_latency_ms: null,
              is_demo: false,
            };
      });
      return {
        source: {
          mode: 'live',
          live_backend_available: true,
          notice: null,
        },
        integrations: merged,
        jobs,
        library,
        calendar,
      };
    } catch (error) {
      const missing = isEndpointMissing(error);
      return {
        source: {
          mode: 'live',
          live_backend_available: false,
          notice: missing
            ? 'Endpoint backend AI Content Factory belum tersedia pada server live ini. Status seluruh akun ditampilkan jujur sebagai Belum Terhubung. Aktifkan Mode Demo di bar atas untuk mencoba alur simulasi.'
            : `${errorMessage(error, 'Gagal memuat data AI Content Factory dari server live.')} Status akun tidak dipalsukan; aktifkan Mode Demo untuk simulasi.`,
        },
        integrations: createDisconnectedIntegrations(),
        jobs: [],
        library: [],
        calendar: [],
      };
    }
  },

  async startOAuth(
    demoMode: boolean,
    providerId: IntegrationProviderId,
    reconnect = false,
  ): Promise<OAuthStartResponse | IntegrationAccount> {
    if (!demoMode) {
      return request<OAuthStartResponse>(`/content-factory/integrations/${providerId}/oauth/start`, {
        method: 'POST',
        body: JSON.stringify({ reconnect }),
      });
    }
    const target = demoIntegrations.find((i) => i.id === providerId);
    if (!target) throw new Error('Layanan integrasi tidak ditemukan.');
    const now = new Date().toISOString();
    const updated: IntegrationAccount = {
      ...target,
      status: 'connected',
      account_name: target.account_name ?? `${target.name} Akun Demo`,
      token_status: 'OAuth aktif (Simulasi Demo) · perpanjangan otomatis',
      token_expires_at: '2027-01-15T23:59:00+07:00',
      error_message: null,
      last_checked_at: now,
      last_latency_ms: 145,
      is_demo: true,
    };
    demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
    return updated;
  },

  async connectApiKey(
    demoMode: boolean,
    providerId: IntegrationProviderId,
    payload: ConnectIntegrationPayload,
  ): Promise<IntegrationAccount> {
    const key = payload.api_key?.trim() ?? '';
    if (key.length < 8) {
      throw new Error('Kunci API terlalu pendek. Periksa kembali kunci dari penyedia layanan.');
    }
    if (!demoMode) {
      // Never persist API key to localStorage/sessionStorage; send strictly to legitimate backend origin.
      return request<IntegrationAccount>(`/content-factory/integrations/${providerId}/connect`, {
        method: 'POST',
        body: JSON.stringify({
          api_key: key,
          account_label: payload.account_label?.trim() || undefined,
          reconnect: Boolean(payload.reconnect),
        }),
      });
    }
    const target = demoIntegrations.find((i) => i.id === providerId);
    if (!target) throw new Error('Layanan integrasi tidak ditemukan.');
    const now = new Date().toISOString();
    const updated: IntegrationAccount = {
      ...target,
      status: 'connected',
      account_name: payload.account_label?.trim() || `${target.name} (Simulasi Demo)`,
      token_status: 'API Key tervalidasi di memori demo (tidak disimpan di localStorage)',
      token_expires_at: null,
      error_message: null,
      last_checked_at: now,
      last_latency_ms: 128,
      is_demo: true,
    };
    demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
    return updated;
  },

  async testConnection(
    demoMode: boolean,
    providerId: IntegrationProviderId,
  ): Promise<{ integration: IntegrationAccount; result: TestIntegrationResponse }> {
    if (!demoMode) {
      const result = await request<TestIntegrationResponse>(
        `/content-factory/integrations/${providerId}/test`,
        { method: 'POST' },
      );
      const list = await request<IntegrationAccount[]>('/content-factory/integrations');
      const found = list.find((i) => i.id === providerId);
      const base = INTEGRATION_CATALOG.find((c) => c.id === providerId)!;
      const integration: IntegrationAccount = found
        ? { ...base, ...found, is_demo: false }
        : {
            ...base,
            status: result.ok ? 'connected' : 'error',
            account_name: null,
            token_status: result.token_status ?? null,
            token_expires_at: null,
            error_message: result.ok ? null : result.message,
            last_checked_at: result.checked_at,
            last_latency_ms: result.latency_ms,
            is_demo: false,
          };
      return { integration, result };
    }

    const target = demoIntegrations.find((i) => i.id === providerId);
    if (!target) throw new Error('Layanan integrasi tidak ditemukan.');
    const now = new Date().toISOString();
    if (target.status === 'disconnected') {
      const errMsg = `Akun ${target.name} belum terhubung. Klik "Hubungkan" terlebih dahulu.`;
      const updated: IntegrationAccount = { ...target, error_message: errMsg, last_checked_at: now };
      demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
      return {
        integration: updated,
        result: { ok: false, latency_ms: 0, message: errMsg, checked_at: now },
      };
    }
    if (target.status === 'expired') {
      const errMsg = `Token OAuth ${target.name} sudah kedaluwarsa. Klik "Hubungkan Ulang" untuk memperbarui sesi.`;
      const updated: IntegrationAccount = { ...target, error_message: errMsg, last_checked_at: now };
      demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
      return {
        integration: updated,
        result: { ok: false, latency_ms: 94, message: errMsg, checked_at: now },
      };
    }
    const latency = 110 + (providerId.length * 9);
    const updated: IntegrationAccount = {
      ...target,
      status: 'connected',
      error_message: null,
      last_checked_at: now,
      last_latency_ms: latency,
    };
    demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
    return {
      integration: updated,
      result: {
        ok: true,
        latency_ms: latency,
        message: `Uji koneksi simulasi ${target.name} berhasil (${latency}ms).`,
        checked_at: now,
        token_status: updated.token_status,
      },
    };
  },

  async disconnectIntegration(
    demoMode: boolean,
    providerId: IntegrationProviderId,
  ): Promise<IntegrationAccount> {
    if (!demoMode) {
      return request<IntegrationAccount>(`/content-factory/integrations/${providerId}/disconnect`, {
        method: 'POST',
      });
    }
    const target = demoIntegrations.find((i) => i.id === providerId);
    if (!target) throw new Error('Layanan integrasi tidak ditemukan.');
    const updated: IntegrationAccount = {
      ...target,
      status: 'disconnected',
      account_name: null,
      token_status: null,
      token_expires_at: null,
      error_message: null,
      last_checked_at: new Date().toISOString(),
      last_latency_ms: null,
      is_demo: true,
    };
    demoIntegrations = demoIntegrations.map((i) => (i.id === providerId ? updated : i));
    return updated;
  },

  async createStudioProject(
    demoMode: boolean,
    input: StudioProjectInput,
  ): Promise<{ job: ProductionJob; libraryItem?: ContentLibraryItem; calendarItems?: CalendarScheduleItem[] }> {
    if (!demoMode) {
      const job = await request<ProductionJob>('/content-factory/projects', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return { job };
    }
    const id = `cf-job-${Date.now()}`;
    const now = new Date().toISOString();
    const estCost = estimateStageCost(input);
    const stages: PipelineStage[] = PIPELINE_STAGE_DEFINITIONS.map((def, idx) => ({
      key: def.key,
      label: def.label,
      status: idx === 0 ? 'completed' : idx === 1 ? 'running' : 'pending',
      progress: idx === 0 ? 100 : idx === 1 ? 45 : 0,
      duration_seconds: idx === 0 ? 12 : idx === 1 ? 9 : null,
      cost_usd: idx === 0 ? 0.03 : idx === 1 ? 0.05 : null,
      preview:
        idx === 0
          ? `Riset selesai untuk "${input.project_name}" (${input.category}, audiens: ${input.target_audience}).`
          : idx === 1
            ? `Menyusun ${input.video_count} naskah (${input.duration_seconds} dtk, gaya ${input.narration_style}).`
            : `Menunggu tahap sebelumnya (${input.video_template}).`,
      safe_logs: [
        idx === 0
          ? `[Demo] Riset topik selesai dalam 12 detik (bahasa: ${input.language}).`
          : idx === 1
            ? `[Demo] Menyusun naskah dalam batas biaya $${input.cost_limit_usd.toFixed(2)}.`
            : `[Demo] Tahap ${def.label} dijadwalkan dalam antrean produksi.`,
      ],
    }));

    const job: ProductionJob = {
      id,
      project_name: input.project_name,
      category: input.category,
      platforms: [...input.platforms],
      video_count: input.video_count,
      cost_limit_usd: input.cost_limit_usd,
      total_cost_usd: Math.min(estCost, 0.08),
      approval_mode: input.approval_mode,
      created_at: now,
      timezone: input.timezone || DEFAULT_TIMEZONE,
      is_demo: true,
      stages,
    };

    const aspect: '9:16' | '16:9' | '1:1' = input.video_template.includes('16:9')
      ? '16:9'
      : input.video_template.includes('1:1')
        ? '1:1'
        : '9:16';

    const libraryItem: ContentLibraryItem = {
      id: `cf-item-${Date.now()}`,
      job_id: id,
      title: `${input.project_name} #1`,
      category: input.category,
      duration_seconds: input.duration_seconds,
      aspect_ratio: aspect,
      thumbnail_accent: '#0f766e',
      thumbnail_label: `${aspect} · ${input.duration_seconds}s`,
      video_preview_url: null,
      script: `Draf naskah untuk "${input.project_name}" (${input.narration_style}) bagi audiens ${input.target_audience}. Bahasa: ${input.language}.`,
      caption: `${input.project_name} — dirancang untuk ${input.target_audience}.`,
      hashtags: [
        `#${input.category.replace(/[^a-zA-Z0-9]/g, '') || 'KontenAI'}`,
        '#AIContentFactory',
        '#KontenIndonesia',
      ],
      approval_status: 'waiting_approval',
      rejection_note: null,
      drive_url: null,
      published_links: [],
      platforms: [...input.platforms],
      created_at: now,
      updated_at: now,
      is_demo: true,
    };

    const scheduleIso = input.schedule_at
      ? `${input.schedule_at}:00+07:00`
      : '2026-12-27T19:00:00+07:00';

    const calendarItems: CalendarScheduleItem[] = input.platforms.map((platform, i) => {
      const matched = demoIntegrations.find((acc) => acc.id === platform);
      return {
        id: `cf-cal-${Date.now()}-${i}`,
        content_id: libraryItem.id,
        content_title: libraryItem.title,
        platform,
        account_name: matched?.account_name ?? `Akun ${platform.toUpperCase()} (Belum Terhubung)`,
        scheduled_at: scheduleIso,
        timezone: DEFAULT_TIMEZONE,
        status: 'waiting_approval',
        is_demo: true,
      };
    });

    demoJobs = [job, ...demoJobs];
    demoLibrary = [libraryItem, ...demoLibrary];
    demoCalendar = [...calendarItems, ...demoCalendar];
    return { job, libraryItem, calendarItems };
  },

  async controlStage(
    demoMode: boolean,
    jobId: string,
    stageKey: PipelineStageKey,
    action: 'retry' | 'cancel',
  ): Promise<ProductionJob> {
    if (!demoMode) {
      return request<ProductionJob>(`/content-factory/jobs/${jobId}/stages/${stageKey}/${action}`, {
        method: 'POST',
      });
    }
    const target = demoJobs.find((j) => j.id === jobId);
    if (!target) throw new Error('Project produksi tidak ditemukan.');
    const updated: ProductionJob = {
      ...target,
      stages: target.stages.map((stage) => {
        if (stage.key !== stageKey) return stage;
        if (action === 'cancel') {
          return {
            ...stage,
            status: 'cancelled',
            safe_logs: [...stage.safe_logs, '[Demo] Tahap dibatalkan oleh operator.'],
          };
        }
        return {
          ...stage,
          status: 'running',
          progress: 25,
          safe_logs: [...stage.safe_logs, '[Demo] Tahap dijalankan ulang (retry) secara aman.'],
        };
      }),
    };
    demoJobs = demoJobs.map((j) => (j.id === jobId ? updated : j));
    return updated;
  },

  async updateLibraryItem(
    demoMode: boolean,
    itemId: string,
    payload: UpdateLibraryItemPayload,
  ): Promise<ContentLibraryItem> {
    if (!demoMode) {
      return request<ContentLibraryItem>(`/content-factory/library/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    }
    const target = demoLibrary.find((i) => i.id === itemId);
    if (!target) throw new Error('Item konten tidak ditemukan.');
    const updated: ContentLibraryItem = {
      ...target,
      title: payload.title.trim(),
      script: payload.script.trim(),
      caption: payload.caption.trim(),
      hashtags: payload.hashtags,
      updated_at: new Date().toISOString(),
    };
    demoLibrary = demoLibrary.map((i) => (i.id === itemId ? updated : i));
    demoCalendar = demoCalendar.map((c) =>
      c.content_id === itemId ? { ...c, content_title: updated.title } : c,
    );
    return updated;
  },

  async decideLibraryItem(
    demoMode: boolean,
    itemId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ): Promise<ContentLibraryItem> {
    if (!demoMode) {
      return request<ContentLibraryItem>(`/content-factory/library/${itemId}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({ note: note?.trim() || undefined }),
      });
    }
    const target = demoLibrary.find((i) => i.id === itemId);
    if (!target) throw new Error('Item konten tidak ditemukan.');
    const updated: ContentLibraryItem = {
      ...target,
      approval_status: decision === 'approve' ? 'approved' : 'rejected',
      rejection_note: decision === 'reject' ? (note?.trim() || 'Ditolak oleh reviewer') : null,
      updated_at: new Date().toISOString(),
    };
    demoLibrary = demoLibrary.map((i) => (i.id === itemId ? updated : i));
    demoCalendar = demoCalendar.map((c) =>
      c.content_id === itemId
        ? { ...c, status: decision === 'approve' ? 'scheduled' : 'failed' }
        : c,
    );
    return updated;
  },

  async createCalendarSchedule(
    demoMode: boolean,
    payload: CreateCalendarSchedulePayload,
  ): Promise<CalendarScheduleItem> {
    if (!demoMode) {
      return request<CalendarScheduleItem>('/content-factory/calendar', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }
    const content = demoLibrary.find((i) => i.id === payload.content_id);
    const created: CalendarScheduleItem = {
      id: `cf-cal-${Date.now()}`,
      content_id: payload.content_id,
      content_title: content?.title ?? 'Konten Terjadwal',
      platform: payload.platform,
      account_name: payload.account_name,
      scheduled_at: payload.scheduled_at,
      timezone: payload.timezone || DEFAULT_TIMEZONE,
      status: content?.approval_status === 'approved' ? 'scheduled' : 'waiting_approval',
      is_demo: true,
    };
    demoCalendar = [created, ...demoCalendar];
    return created;
  },
};
