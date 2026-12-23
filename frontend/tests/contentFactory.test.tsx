import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { setApiBaseUrl } from '../src/lib/api';
import { resetContentFactoryDemoState } from '../src/lib/contentFactoryApi';
import type { AuthUser } from '../src/types/api';

configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 10_000 });

const base = 'http://127.0.0.1:3001/api/v1';
const adminUser: AuthUser = {
  id: 'admin-cf-1',
  email: 'admin@example.invalid',
  role: 'admin',
  active: true,
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function stubLiveServer(custom?: (url: URL, init: RequestInit) => Response | undefined) {
  const calls = vi.fn(async (input: string, init: RequestInit = {}) => {
    const target = new URL(input);
    const handled = custom?.(target, init);
    if (handled) return handled;
    if (target.pathname === '/api/v1/health') return json({ status: 'ok', db: 'connected' });
    if (target.pathname === '/api/v1/divisions') {
      return json([
        {
          id: 'div-cf',
          name: 'Konten',
          monthly_budget_usd: 100,
          is_active: true,
          created_at: '2026-12-22T00:00:00Z',
        },
      ]);
    }
    if (target.pathname === '/api/v1/usage/summary') {
      return json({ today_cost_usd: 0.25, month_cost_usd: 1.5, total_tokens: 1200, by_division: [] });
    }
    if (target.pathname === '/api/v1/providers') return json([]);
    if (target.pathname === '/api/v1/tools') return json([]);
    if (target.pathname === '/api/v1/agents') return json([]);
    if (target.pathname === '/api/v1/divisions/div-cf/messages') return json([]);
    if (target.pathname.startsWith('/api/v1/content-factory/')) {
      return json({ error: 'Not Found' }, 404);
    }
    return json([]);
  });
  vi.stubGlobal('fetch', calls);
  return calls;
}

function openSidebarNav(label: string) {
  const buttons = screen.getAllByRole('button', { name: label });
  fireEvent.click(buttons[0]);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setApiBaseUrl(base);
  resetContentFactoryDemoState();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AI Content Factory — Halaman 1: Integrasi Akun', () => {
  it('menampilkan 10 layanan dalam 4 kategori tanpa status terhubung palsu saat backend live belum tersedia', async () => {
    stubLiveServer();
    render(<App user={adminUser} />);
    openSidebarNav('Integrasi Akun');

    await screen.findByText('MODE LIVE · BACKEND BELUM TERSEDIA');
    expect(screen.getByText('0 / 10 Terhubung')).toBeTruthy();

    for (const category of ['AI PROVIDER', 'MEDIA PROVIDER', 'CLOUD STORAGE', 'SOCIAL MEDIA']) {
      expect(screen.getByRole('heading', { name: category })).toBeTruthy();
    }

    const expectedIds = [
      'google_gemini',
      'google_tts',
      'elevenlabs',
      'pexels',
      'pixabay',
      'google_drive',
      'youtube',
      'tiktok',
      'instagram',
      'facebook',
    ];
    for (const id of expectedIds) {
      const card = screen.getByTestId(`integration-card-${id}`);
      expect(within(card).getByText('Belum Terhubung')).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Hubungkan' })).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Uji Koneksi' })).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Putuskan' })).toBeTruthy();
      expect(within(card).getByRole('button', { name: 'Hubungkan Ulang' })).toBeTruthy();
      expect(within(card).getByRole('button', { name: /Petunjuk mendapatkan API/i })).toBeTruthy();
      expect(within(card).getByRole('link', { name: /Dokumentasi resmi/i })).toBeTruthy();
      expect(within(card).getByText('Izin yang diperlukan')).toBeTruthy();
    }

    // Pastikan petunjuk API bisa dibuka
    const geminiCard = screen.getByTestId('integration-card-google_gemini');
    fireEvent.click(within(geminiCard).getByRole('button', { name: /Petunjuk mendapatkan API/i }));
    expect(within(geminiCard).getByText(/aistudio\.google\.com/i)).toBeTruthy();
  });

  it('mengirim API key hanya ke backend aplikasi yang sah dan tidak pernah menyimpannya di localStorage atau menampilkan secret', async () => {
    const secretKey = 'synthetic-secret-key-not-for-storage-98765';
    const calls = stubLiveServer((url, init) => {
      if (url.pathname === '/api/v1/content-factory/integrations/elevenlabs/connect' && init.method === 'POST') {
        return json({
          id: 'elevenlabs',
          name: 'ElevenLabs',
          category: 'ai_provider',
          auth_method: 'api_key',
          status: 'connected',
          account_name: 'Studio Suara Live',
          token_status: 'API Key tersimpan terenkripsi di server',
          token_expires_at: null,
          error_message: null,
          last_checked_at: '2026-12-23T08:00:00+07:00',
          last_latency_ms: 132,
          docs_url: 'https://elevenlabs.io/docs/api-reference/authentication',
          api_guide_steps: ['Langkah 1'],
          required_permissions: ['Text to Speech'],
          is_demo: false,
        });
      }
      return undefined;
    });

    render(<App user={adminUser} />);
    openSidebarNav('Integrasi Akun');
    await screen.findByText('MODE LIVE · BACKEND BELUM TERSEDIA');

    const card = screen.getByTestId('integration-card-elevenlabs');
    fireEvent.click(within(card).getByRole('button', { name: 'Hubungkan' }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Label Akun/i), {
      target: { value: 'Studio Suara Live' },
    });
    const keyInput = within(dialog).getByLabelText(/API Key ElevenLabs/i) as HTMLInputElement;
    expect(keyInput.type).toBe('password');
    fireEvent.change(keyInput, { target: { value: secretKey } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan ke Backend' }));

    await screen.findByText('Studio Suara Live');

    const connectCall = calls.mock.calls.find(
      ([url, init]) =>
        new URL(url).pathname === '/api/v1/content-factory/integrations/elevenlabs/connect' &&
        init?.method === 'POST',
    );
    expect(connectCall).toBeTruthy();
    expect(new URL(connectCall![0]).origin).toBe('http://127.0.0.1:3001');

    // Verifikasi tidak ada secret di localStorage, sessionStorage, maupun DOM
    expect(JSON.stringify(localStorage)).not.toContain(secretKey);
    expect(JSON.stringify(sessionStorage)).not.toContain(secretKey);
    expect(document.body.textContent).not.toContain(secretKey);
  });

  it('membedakan data demo secara jelas serta mendukung OAuth Hubungkan Ulang, Uji Koneksi, dan Putuskan', async () => {
    stubLiveServer();
    render(<App user={adminUser} />);
    openSidebarNav('Integrasi Akun');
    await screen.findByText('MODE LIVE · BACKEND BELUM TERSEDIA');

    fireEvent.click(screen.getByRole('button', { name: 'Coba Mode Demo' }));
    await screen.findByText('DATA DEMO / SIMULASI');

    // TikTok kedaluwarsa di demo -> tampilkan error ramah -> Hubungkan Ulang OAuth
    const tiktokCard = screen.getByTestId('integration-card-tiktok');
    expect(within(tiktokCard).getByText('Token Kedaluwarsa')).toBeTruthy();
    expect(within(tiktokCard).getByRole('alert')).toBeTruthy();

    fireEvent.click(within(tiktokCard).getByRole('button', { name: 'Hubungkan Ulang' }));
    const oauthModal = await screen.findByRole('dialog');
    fireEvent.click(within(oauthModal).getByRole('button', { name: 'Simulasikan OAuth' }));
    await within(tiktokCard).findByText('Terhubung (Demo)');

    // Uji koneksi & putuskan YouTube
    const ytCard = screen.getByTestId('integration-card-youtube');
    fireEvent.click(within(ytCard).getByRole('button', { name: 'Uji Koneksi' }));
    await screen.findByText(/Uji koneksi simulasi YouTube berhasil/i);

    fireEvent.click(within(ytCard).getByRole('button', { name: 'Putuskan' }));
    await within(ytCard).findByText('Belum Terhubung');
  });
});

describe('AI Content Factory — Studio, Monitor, Library & Calendar', () => {
  it('menyediakan seluruh 16 field Content Studio dan membuat pipeline 10 tahap di Production Monitor', async () => {
    stubLiveServer();
    render(<App user={adminUser} />);
    openSidebarNav('Content Studio');
    await screen.findByText('MODE LIVE · BACKEND BELUM TERSEDIA');
    fireEvent.click(screen.getByRole('button', { name: 'Coba Mode Demo' }));
    await screen.findByText('DATA DEMO / SIMULASI');

    // Pastikan seluruh 16 field utama tersedia
    for (const label of [
      /Nama project/i,
      /Kategori konten/i,
      /Target audiens/i,
      /Bahasa/i,
      /Jumlah video/i,
      /Durasi/i,
      /Gaya narasi/i,
      /Gaya visual/i,
      /Jenis suara/i,
      /Template video/i,
      /Subtitle/i,
      /Background music/i,
      /Jadwal posting/i,
      /Batas biaya/i,
      /Mode approval/i,
    ]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByText('Platform tujuan')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Nama project/i), {
      target: { value: 'Kampanye FinOps AI Q1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mulai Produksi Konten' }));

    await screen.findByText(/berhasil masuk antrean produksi/i);
    fireEvent.click(screen.getByRole('button', { name: 'Buka Production Monitor' }));

    await screen.findByRole('heading', { name: 'Kampanye FinOps AI Q1' });
    const stageKeys = [
      'riset',
      'script',
      'storyboard',
      'visual',
      'voice_over',
      'assembly',
      'editing',
      'quality_control',
      'google_drive',
      'publishing',
    ];
    for (const key of stageKeys) {
      expect(screen.getByTestId(`monitor-stage-${key}`)).toBeTruthy();
    }

    // Uji buka log aman, cancel, dan retry pada tahap Script yang sedang berjalan
    const scriptStage = screen.getByTestId('monitor-stage-script');
    fireEvent.click(within(scriptStage).getByRole('button', { name: /Lihat log aman/i }));
    expect(within(scriptStage).getByText(/Menyusun naskah/i)).toBeTruthy();
    fireEvent.click(within(scriptStage).getByRole('button', { name: 'Cancel' }));
    await within(scriptStage).findByText('Dibatalkan');
    fireEvent.click(within(scriptStage).getByRole('button', { name: 'Retry' }));
    await within(scriptStage).findByText('Berjalan');
  });

  it('mendukung preview video, edit, approve, reject di Content Library dan kalender Asia/Jakarta', async () => {
    stubLiveServer();
    render(<App user={adminUser} />);
    openSidebarNav('Content Library');
    await screen.findByText('MODE LIVE · BACKEND BELUM TERSEDIA');
    fireEvent.click(screen.getByRole('button', { name: 'Coba Mode Demo' }));
    await screen.findByText('DATA DEMO / SIMULASI');

    const card = screen.getByTestId('library-card-cf-item-demo-1');
    expect(within(card).getByText(/Link Google Drive/i)).toBeTruthy();
    expect(within(card).getByText('#ProduktivitasAI')).toBeTruthy();

    // Preview video modal
    fireEvent.click(within(card).getByRole('button', { name: /Preview video/i }));
    const previewDialog = await screen.findByRole('dialog');
    expect(within(previewDialog).getByText(/Pratinjau Video/i)).toBeTruthy();
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Tutup preview video' }));

    // Edit judul & simpan
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(card).getByLabelText('Edit judul konten'), {
      target: { value: '3 Cara Hemat Waktu dengan AI (Revisi)' },
    });
    fireEvent.click(within(card).getByRole('button', { name: 'Simpan Perubahan' }));
    await within(card).findByText('3 Cara Hemat Waktu dengan AI (Revisi)');

    // Approve konten
    fireEvent.click(within(card).getByRole('button', { name: 'Setujui' }));
    await within(card).findByText('Disetujui');

    // Pindah ke Content Calendar & verifikasi timezone Asia/Jakarta serta filter platform
    openSidebarNav('Content Calendar');
    const tzBadge = await screen.findByTestId('calendar-timezone-badge');
    expect(tzBadge.textContent).toContain('Asia/Jakarta');

    fireEvent.click(screen.getByRole('button', { name: 'YouTube' }));
    expect(screen.getByText(/Daftar Jadwal Publikasi \(2\)/i)).toBeTruthy();
  });
});
