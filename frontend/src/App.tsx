import { Operations } from './components/Operations';
import { Workflow } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CalendarDays,
  Clapperboard,
  Command,
  Film,
  Gauge,
  Home,
  Link2,
  Menu,
  Moon,
  PanelRight,
  Sliders,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { api, errorMessage, getApiBaseUrl, setApiBaseUrl } from './lib/api';
import { DEFAULT_TOOLS, mockApi } from './lib/mockStore';
import { formatUsd } from './lib/format';
import { useDivisionFeed } from './lib/useDivisionFeed';
import { useContentFactory } from './lib/useContentFactory';
import type {
  AvailableTool,
  CreateAgentPayload,
  CreateDivisionPayload,
  CreateProviderPayload,
  Division,
  LlmProvider,
  NotificationSettings,
  SendCommandPayload,
  TaskActionPayload,
  TestLlmPayload,
  UpdateAgentPayload,
  UpdateProviderPayload,
  UpdateSettingsPayload,
  UsageSummary,
} from './types/api';
import {
  DivisionSidebar,
  isContentFactoryView,
  type AppView,
} from './components/DivisionSidebar';
import { GroupChatView } from './components/GroupChatView';
import { AgentsView } from './components/AgentsView';
import { ProvidersView } from './components/ProvidersView';
import { FinOpsView } from './components/FinOpsView';
import { NotificationsModal } from './components/NotificationsModal';
import { Account, type User } from './components/Access';
import { ContextRail } from './components/ContextRail';
import { IntegrationsView } from './components/content-factory/IntegrationsView';
import { ContentStudioView } from './components/content-factory/ContentStudioView';
import { ProductionMonitorView } from './components/content-factory/ProductionMonitorView';
import { ContentLibraryView } from './components/content-factory/ContentLibraryView';
import { ContentCalendarView } from './components/content-factory/ContentCalendarView';

export function App({user}: {user: User}) {
  const [demoMode, setDemoMode] = useState(false);
  const [activeView, setActiveView] = useState<AppView>('chat');
  const apiBaseUrl = getApiBaseUrl();
  const source = JSON.stringify([user.id, apiBaseUrl, demoMode]);
  return <Workspace key={source} user={user} demoMode={demoMode} setDemoMode={setDemoMode}
    activeView={activeView} setActiveView={setActiveView}
    apiBaseUrlState={apiBaseUrl} source={source} />;
}

function Workspace({ user, demoMode, setDemoMode, activeView, setActiveView, apiBaseUrlState, source }: {
  user: User;
  demoMode: boolean;
  setDemoMode: (next: boolean) => void;
  activeView: AppView;
  setActiveView: (view: AppView) => void;
  apiBaseUrlState: string;
  source: string;
}) {
  const admin = user.role === 'admin';
  const backend = demoMode ? mockApi : api;
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('acc_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [healthStatus, setHealthStatus] = useState<'online' | 'offline' | 'checking'>('checking');

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  const [divisions, setDivisions] = useState<Division[]>([]);
  const [selectedDivisionId, setSelectedDivisionId] = useState<string | null>(null);
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [availableTools, setAvailableTools] = useState<AvailableTool[]>(DEFAULT_TOOLS);
  const { agents, messages, artifacts: artifactsByTask, loading: loadingFeed, error: feedError,
    refresh: refreshFeed, applyTask } = useDivisionFeed(selectedDivisionId, demoMode, source);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifSettings, setNotifSettings] = useState<NotificationSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [loadingUsage, setLoadingUsage] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);
  const bootstrapRequest = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
      setToast({ message, tone });
      clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 4500);
    },
    [],
  );

  const inContentFactory = isContentFactoryView(activeView);
  const contentFactory = useContentFactory(inContentFactory, demoMode, source, showToast);

  const loadBootstrap = useCallback(async () => {
    const request = ++bootstrapRequest.current;
    try {
      if (!demoMode) {
        setHealthStatus('checking');
        await api.health();
        if (bootstrapRequest.current !== request) return;
      }

      const [divs, provs, summary, tools] = await Promise.all([
        backend.getDivisions(),
        admin ? backend.getProviders() : Promise.resolve([]),
        backend.getUsageSummary().catch(() => null),
        backend.getTools().catch(() => DEFAULT_TOOLS),
      ]);
      if (bootstrapRequest.current !== request) return;
      setHealthStatus('online');
      setDivisions(divs);
      setProviders(provs);
      if (summary) setUsage(summary);
      setAvailableTools(tools.length > 0 ? tools : DEFAULT_TOOLS);
      setSelectedDivisionId((curr) =>
        curr && divs.some((d) => d.id === curr) ? curr : (divs[0]?.id ?? null),
      );
    } catch {
      if (bootstrapRequest.current === request) setHealthStatus('offline');
    }
  }, [admin, backend, demoMode]);

  const refreshDivision = useCallback(async () => {
    if (await refreshFeed({ full: true })) showToast('Data berhasil disegarkan', 'success');
  }, [refreshFeed, showToast]);

  const loadUsage = useCallback(async (notifySync = false) => {
    setLoadingUsage(true);
    try {
      const summary = demoMode ? await mockApi.getUsageSummary() : await api.getUsageSummary();
      setUsage(summary);
      if (notifySync) showToast('Ringkasan biaya disegarkan', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memuat ringkasan biaya', 'error');
    } finally {
      setLoadingUsage(false);
    }
  }, [demoMode, showToast]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
    localStorage.setItem('acc_theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#FAFAFA' : '#111113');
    }
  }, [theme]);



  useEffect(() => {
    void loadBootstrap();
    return () => { bootstrapRequest.current++; };
  }, [loadBootstrap]);

  useEffect(() => {
    return () => clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    if (selectedDivisionId && healthStatus === 'online') void refreshFeed({ full: true });
  }, [healthStatus, selectedDivisionId, refreshFeed]);

  useEffect(() => {
    if (healthStatus !== 'online' || !selectedDivisionId || activeView !== 'chat') return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshFeed({ poll: true });
    }, 4000);
    return () => clearInterval(timer);
  }, [healthStatus, selectedDivisionId, activeView, refreshFeed]);

  useEffect(() => {
    if (!demoMode && healthStatus !== 'online') return;
    const controller = new AbortController();
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const updated = await backend.getDivisions(controller.signal);
        if (!controller.signal.aborted) setDivisions(updated);
      } catch {
        // Pertahankan daftar divisi saat penyegaran berkala gagal.
      } finally {
        busy = false;
      }
    }, 20_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [backend, demoMode, healthStatus]);

  const handleCreateDivision = async (payload: CreateDivisionPayload) => {
    try {
      const created = await backend.createDivision(payload);
      setDivisions((current) => [...current.filter((division) => division.id !== created.id), created]);
      setSelectedDivisionId(created.id);
      showToast(`Divisi "${created.name}" berhasil dibuat`, 'success');
    } catch (err) {
      showToast(errorMessage(err, 'Gagal membuat divisi'), 'error');
      throw err;
    }
  };

  const handleSendCommand = async (payload: SendCommandPayload, idempotencyKey: string) => {
    if (!selectedDivisionId || user.role === 'viewer') throw new Error('Pengiriman tidak diizinkan');
    const task = await backend.sendCommand(selectedDivisionId, payload, idempotencyKey);
    if (!task?.id || task.division_id !== selectedDivisionId) {
      throw new Error('Respons perintah tidak lengkap. Coba kirim lagi dengan isi yang sama.');
    }
    applyTask(task, true);
    showToast('Perintah diterima', 'success');
    void refreshFeed();
  };

  const handleTaskAction = async (taskId: string, payload: TaskActionPayload) => {
    if (!selectedDivisionId || user.role === 'viewer') throw new Error('Keputusan tidak diizinkan');
    const task = await backend.performTaskAction(taskId, payload);
    applyTask(task);
    showToast(
      payload.action === 'revise' ? 'Revisi masuk antrean'
        : payload.action === 'reject' ? 'Tugas ditolak'
          : payload.proposal_id ? 'Aksi disetujui dan masuk antrean'
            : 'Hasil tugas disetujui',
      'success',
    );
    void refreshFeed();
  };

  const handleCreateAgent = async (payload: CreateAgentPayload) => {
    try {
      if (demoMode) {
        await mockApi.createAgent(payload);
      } else {
        await api.createAgent(payload);
      }
      if (selectedDivisionId) await refreshFeed({ full: true });
      showToast(`Agen @${payload.name} berhasil dibuat`, 'success');
    } catch (err) {
      showToast(errorMessage(err, 'Gagal membuat agen'), 'error');
      throw err;
    }
  };

  const handleUpdateAgent = async (id: string, payload: UpdateAgentPayload) => {
    try {
      if (demoMode) {
        await mockApi.updateAgent(id, payload);
      } else {
        await api.updateAgent(id, payload);
      }
      if (selectedDivisionId) await refreshFeed({ full: true });
      showToast('Pengaturan agen diperbarui', 'success');
    } catch (err) {
      showToast(errorMessage(err, 'Gagal memperbarui agen'), 'error');
      throw err;
    }
  };

  const handleCreateProvider = async (payload: CreateProviderPayload) => {
    try {
      const created = await backend.createProvider(payload);
      setProviders((current) => [...current.filter((provider) => provider.id !== created.id), created]);
      showToast(`Provider "${payload.name}" berhasil disimpan`, 'success');
    } catch (err) {
      showToast(errorMessage(err, 'Gagal menambahkan provider'), 'error');
      throw err;
    }
  };

  const handleUpdateProvider = async (id: string, payload: UpdateProviderPayload) => {
    try {
      const updated = await backend.updateProvider(id, payload);
      setProviders((current) => current.map((provider) => provider.id === id ? updated : provider));
      showToast(
        payload.api_key ? 'API Key berhasil diganti' : 'Provider berhasil diperbarui',
        'success',
      );
    } catch (err) {
      showToast(errorMessage(err, 'Gagal memperbarui provider'), 'error');
      throw err;
    }
  };

  const handleDeleteProvider = async (id: string) => {
    try {
      await backend.deleteProvider(id);
      setProviders((current) => current.filter((provider) => provider.id !== id));
      showToast('Provider dihapus', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menghapus provider', 'error');
    }
  };

  const handleTestLlm = async (payload: TestLlmPayload) => {
    try {
      const res = demoMode ? await mockApi.testLlm(payload) : await api.testLlm(payload);
      showToast(`Koneksi AI berhasil (${res.latency_ms}ms)`, 'success');
      return res;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Tes koneksi AI gagal', 'error');
      throw err;
    }
  };

  const handleOpenNotifications = async () => {
    if (!admin) return;
    setNotifOpen(true);
    setLoadingSettings(true);
    setSettingsError(null);
    try {
      setNotifSettings(await backend.getSettings());
    } catch (error) {
      setSettingsError(errorMessage(error, 'Gagal memuat pengaturan notifikasi'));
    } finally {
      setLoadingSettings(false);
    }
  };

  const handleSaveNotifications = async (payload: UpdateSettingsPayload) => {
    if (!admin) throw new Error('Pengaturan hanya tersedia untuk admin');
    setNotifSettings(await backend.updateSettings(payload));
    showToast('Pengaturan notifikasi tersimpan', 'success');
  };

  const displayedDivisions = loadingFeed || feedError ? divisions : divisions.map((division) =>
    division.id === selectedDivisionId
      ? { ...division, pending_approvals_count: messages.filter((message) => message.status === 'waiting_approval').length }
      : division,
  );
  const selectedDivision = displayedDivisions.find((d) => d.id === selectedDivisionId) ?? null;

  const mobileTabs: { id: AppView; label: string; title: string; icon: typeof Terminal }[] = [
    { id: 'chat', label: 'Chat', title: 'Ruang Chat', icon: Terminal },
    { id: 'cf-integrations', label: 'Factory', title: 'AI Content Factory — Integrasi Akun', icon: Clapperboard },
    { id: 'agents', label: 'Agen', title: 'Agen AI', icon: Command },
    { id: 'providers', label: 'API Key', title: 'Provider & API Key', icon: Sliders },
    { id: 'operations', label: 'Kontrol', title: 'Kontrol divisi', icon: Workflow },
    { id: 'finops', label: 'Biaya', title: 'Pantau Biaya', icon: Activity },
  ];

  const contentFactoryTabs: { id: AppView; label: string; icon: typeof Link2 }[] = [
    { id: 'cf-integrations', label: 'Integrasi Akun', icon: Link2 },
    { id: 'cf-studio', label: 'Content Studio', icon: Clapperboard },
    { id: 'cf-monitor', label: 'Production Monitor', icon: Gauge },
    { id: 'cf-library', label: 'Content Library', icon: Film },
    { id: 'cf-calendar', label: 'Content Calendar', icon: CalendarDays },
  ];

  const todayCost = usage?.today_cost_usd ?? 0;
  const viewIntro = {
    chat: {
      title: 'Semua pekerjaan AI, dalam satu ruang.',
      detail: 'Beri arahan, ikuti prosesnya, dan setujui hasilnya dengan mudah.',
    },
    agents: {
      title: 'Bangun tim AI sesuai kebutuhanmu.',
      detail: 'Atur peran, model, dan alat yang membantu setiap agen bekerja.',
    },
    providers: {
      title: 'Pilih model yang paling cocok.',
      detail: 'Hubungkan penyedia AI dan kelola kunci API dalam satu tempat.',
    },
    operations: { title: 'Kontrol divisi', detail: 'Atur alur agen, batasi biaya, dan tinjau aktivitas.' },
    finops: {
      title: 'Biaya AI tetap terkendali.',
      detail: 'Pantau pemakaian dan anggaran setiap divisi secara jelas.',
    },
    'cf-integrations': {
      title: 'Integrasi Akun AI Content Factory.',
      detail: 'Hubungkan AI provider, media stok, Google Drive, dan akun sosial media secara aman.',
    },
    'cf-studio': {
      title: 'Content Studio.',
      detail: 'Susun brief, gaya visual, suara, platform tujuan, batas biaya, dan mode approval.',
    },
    'cf-monitor': {
      title: 'Production Monitor.',
      detail: 'Pantau 10 tahap produksi dari Riset hingga Publishing beserta log aman dan kontrol retry/cancel.',
    },
    'cf-library': {
      title: 'Content Library.',
      detail: 'Tinjau pratinjau video, naskah, caption, hashtag, tautan Drive, dan lakukan persetujuan.',
    },
    'cf-calendar': {
      title: 'Content Calendar.',
      detail: 'Kelola jadwal publikasi per akun dan per platform dengan zona waktu default Asia/Jakarta (WIB).',
    },
  }[activeView];

  const breadcrumbLabel: Record<AppView, string> = {
    chat: 'Ruang Chat',
    agents: 'Agen AI',
    providers: 'Provider',
    operations: 'Kontrol',
    finops: 'Biaya',
    'cf-integrations': 'Content Factory / Integrasi Akun',
    'cf-studio': 'Content Factory / Content Studio',
    'cf-monitor': 'Content Factory / Production Monitor',
    'cf-library': 'Content Factory / Content Library',
    'cf-calendar': 'Content Factory / Content Calendar',
  };

  const openLanding = () => window.location.assign('/');

  return (
    <div className="app-shell flex h-dvh w-full overflow-hidden bg-neu text-neu-primary">
      <DivisionSidebar admin={admin}
        divisions={displayedDivisions}
        selectedDivisionId={selectedDivisionId}
        activeView={activeView}
        demoMode={demoMode}
        healthStatus={healthStatus}
        apiBaseUrl={apiBaseUrlState}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectDivision={setSelectedDivisionId}
        onSelectView={setActiveView}
        onCreateDivision={handleCreateDivision}
        onToggleDemoMode={(next) => {
          setDemoMode(next);
          showToast(next ? 'Mode Demo diaktifkan' : 'Beralih ke Server Live', 'info');
        }}
        onUpdateApiBaseUrl={(url) => {
          setApiBaseUrl(url);
          window.location.reload();
        }}
      />

      {/* Main Console Column */}
      <div className="app-content flex min-w-0 flex-1 flex-col bg-neu">
        {/* Unified Top Console Bar with Sleek Raised Status Pill */}
        <header className="app-header flex items-center justify-between gap-3 border-b neu-divider bg-neu px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="neu-btn-sm flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-neu-primary md:hidden"
              aria-label="Buka daftar divisi"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={openLanding}
              className="neu-btn-sm flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-neu-accent"
              title="Kembali ke beranda"
              aria-label="Kembali ke beranda"
            >
              <Home className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[10px] font-bold uppercase tracking-[0.18em] text-neu-accent">
                Workspace / {breadcrumbLabel[activeView]}
              </span>
              <span className="truncate text-sm font-bold tracking-tight text-neu-primary sm:text-base">
                {inContentFactory ? 'AI Content Factory' : selectedDivision ? selectedDivision.name : 'Pusat Kendali AI'}
              </span>
            </div>
          </div>

          {/* Raised Neumorphic Top Status Pill */}
          <div className="neu-raised-sm flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 sm:gap-2.5 sm:px-3">
            <button type="button"
              className="neu-btn-sm flex h-6 w-6 items-center justify-center rounded-full text-neu-secondary xl:hidden"
              onClick={() => setContextOpen(true)} aria-expanded={contextOpen}
              aria-controls="division-context" aria-label="Buka panel konteks">
              <PanelRight className="h-3.5 w-3.5" />
            </button>
            {/* Static API Online/Offline LED */}
            <div
              className="flex cursor-default select-none items-center gap-1.5 font-mono text-[11px] text-neu-secondary"
              title={
                demoMode
                  ? 'Mode Demo Aktif'
                  : healthStatus === 'online'
                    ? 'Server Aktif'
                    : 'Server Mati'
              }
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  healthStatus === 'online'
                    ? 'led-emerald'
                    : healthStatus === 'checking'
                      ? 'led-cyan animate-pulse'
                      : 'led-rose'
                }`}
              />
              <span className="hidden sm:inline">
                {demoMode ? 'Demo' : healthStatus === 'online'
                  ? 'Server Aktif'
                  : healthStatus === 'checking'
                    ? 'Menghubungkan'
                    : 'Server Mati'}
              </span>
            </div>

            <span className="h-3.5 w-px bg-neu-sep" />

            {/* Tactile Demo Mode Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !demoMode;
                setDemoMode(next);
                showToast(next ? 'Mode Demo diaktifkan' : 'Beralih ke Server Live', 'info');
              }}
              className={`neu-btn-sm flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider ${
                demoMode
                  ? 'neu-pressed text-neu-amber'
                  : 'text-neu-secondary hover:text-neu-primary'
              }`}
              title="Aktifkan atau matikan Mode Demo"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  demoMode ? 'led-amber' : 'led-off'
                }`}
              />
              DEMO
            </button>

            <span className="h-3.5 w-px bg-neu-sep" />

            {/* Static Today's Cost Meter in JetBrains Mono */}
            <div
              className="app-header-cost cursor-default select-none font-mono text-xs font-semibold text-neu-primary"
              title="Perkiraan biaya AI hari ini"
            >
              {formatUsd(todayCost)}
              <span className="ml-1 hidden text-[10px] font-normal text-neu-secondary sm:inline">
                /hari
              </span>
            </div>

            <span className="h-3.5 w-px bg-neu-sep" />

            <Account user={user} />
            {admin && <button
              type="button"
              onClick={handleOpenNotifications}
              className={`neu-btn-sm flex h-6 w-6 items-center justify-center rounded-full text-neu-secondary hover:text-neu-primary ${
                notifOpen ? 'neu-pressed text-neu-accent' : ''
              }`}
              title="Pengaturan Notifikasi HP"
              aria-label="Pengaturan Notifikasi HP"
            >
              <Bell className="h-3.5 w-3.5" />
            </button>}

            {/* Tactile Light / Dark Mode Switch */}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="neu-btn-sm flex h-6 w-6 items-center justify-center rounded-full text-neu-secondary hover:text-neu-primary"
              title={theme === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'}
              aria-label={theme === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'}
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-neu-amber" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-neu-accent" />
              )}
            </button>
          </div>
        </header>

        {/* Recessed Offline Alert Strip */}
        {!demoMode && healthStatus === 'offline' && (
          <div className="px-4 pt-3">
            <div className="neu-inset flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-neu-primary">
                <AlertTriangle className="h-4 w-4 shrink-0 text-neu-amber" />
                <span className="text-neu-secondary">
                  Server tidak dapat dijangkau di{' '}
                  <code className="font-mono text-neu-primary">{apiBaseUrlState}</code>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadBootstrap}
                  className="neu-btn-sm rounded-xl px-3 py-1 font-mono text-[11px] font-medium text-neu-primary"
                >
                  Coba Lagi
                </button>
                <button
                  type="button"
                  onClick={() => setDemoMode(true)}
                  className="neu-btn-sm rounded-xl px-3 py-1 font-mono text-[11px] font-semibold text-neu-amber"
                >
                  Pakai Mode Demo
                </button>
              </div>
            </div>
          </div>
        )}

        <section className="app-hero" aria-label="Ringkasan workspace">
          <div className="app-hero-copy">
            <span className="app-hero-eyebrow">AI COMMAND CENTER</span>
            <h2>{viewIntro.title}</h2>
            <p>{viewIntro.detail}</p>
          </div>
          <div className="app-hero-stats" aria-label="Statistik ringkas">
            <div><strong>{divisions.length}</strong><span>Divisi</span></div>
            <div><strong>{agents.length}</strong><span>Agen aktif</span></div>
            <div><strong>{selectedDivision?.pending_approvals_count ?? 0}</strong><span>Perlu persetujuan</span></div>
          </div>
        </section>

        {/* Quick Sub-Navigation Strip for AI Content Factory Pages */}
        {inContentFactory && (
          <nav
            aria-label="Navigasi AI Content Factory"
            className="flex items-center gap-2 overflow-x-auto border-b neu-divider bg-neu px-4 py-2 sm:px-6"
          >
            {contentFactoryTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveView(tab.id)}
                  className={`neu-btn-sm inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                    active ? 'neu-pressed text-neu-primary' : 'text-neu-secondary hover:text-neu-primary'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-neu-accent' : 'text-neu-muted'}`} />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        )}

        {/* Active Module Workspace + Right Context Rail (Variant 1 3-Column Command Layout) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="app-main min-h-0 min-w-0 flex-1 overflow-hidden">
            {activeView === 'chat' && (
              <GroupChatView key={selectedDivisionId ?? ''} role={user.role}
                division={selectedDivision}
                draftKey={`acc_command_draft_${source}/${selectedDivisionId ?? ''}`}
                agents={agents}
                messages={messages}
                artifactsByTask={artifactsByTask}
                loading={loadingFeed}
                feedError={feedError}
                onRefresh={refreshDivision}
                onConflict={() => refreshFeed()}
                onSendCommand={handleSendCommand}
                onTaskAction={handleTaskAction}
                onNavigateToAgents={() => setActiveView('agents')}
                onNotify={showToast}
              />
            )}
            {admin && activeView === 'agents' && (
              <AgentsView
                division={selectedDivision}
                agents={agents}
                providers={providers}
                availableTools={availableTools}
                onCreateAgent={handleCreateAgent}
                onUpdateAgent={handleUpdateAgent}
                onNavigateToProviders={() => setActiveView('providers')}
              />
            )}
            {admin && activeView === 'providers' && (
              <ProvidersView
                providers={providers}
                onCreateProvider={handleCreateProvider}
                onUpdateProvider={handleUpdateProvider}
                onDeleteProvider={handleDeleteProvider}
                onTestLlm={handleTestLlm}
              />
            )}
            {admin && activeView === 'operations' && (demoMode
              ? <p className="p-5">Matikan mode demo untuk mengelola divisi.</p>
              : <Operations key={selectedDivisionId} division={selectedDivision} refresh={async () => {
                await loadBootstrap();
                if (selectedDivisionId) await refreshFeed({ full: true });
              }} />)}
            {activeView === 'finops' && (
              <FinOpsView
                usage={usage}
                loading={loadingUsage}
                onRefresh={() => loadUsage(true)}
              />
            )}
            {activeView === 'cf-integrations' && (
              <IntegrationsView
                readOnly={user.role === 'viewer'}
                source={contentFactory.snapshot.source}
                integrations={contentFactory.snapshot.integrations}
                loading={contentFactory.loading}
                onRefresh={() => void contentFactory.refresh()}
                onStartOAuth={contentFactory.startOAuth}
                onConnectApiKey={contentFactory.connectApiKey}
                onTestConnection={contentFactory.testConnection}
                onDisconnect={contentFactory.disconnect}
                onSwitchToDemo={() => setDemoMode(true)}
                onSwitchToLive={() => setDemoMode(false)}
              />
            )}
            {activeView === 'cf-studio' && (
              <ContentStudioView
                readOnly={user.role === 'viewer'}
                source={contentFactory.snapshot.source}
                integrations={contentFactory.snapshot.integrations}
                onCreateProject={contentFactory.createProject}
                onOpenIntegrations={() => setActiveView('cf-integrations')}
                onOpenMonitor={() => setActiveView('cf-monitor')}
                onSwitchToDemo={() => setDemoMode(true)}
                onSwitchToLive={() => setDemoMode(false)}
              />
            )}
            {activeView === 'cf-monitor' && (
              <ProductionMonitorView
                readOnly={user.role === 'viewer'}
                source={contentFactory.snapshot.source}
                jobs={contentFactory.snapshot.jobs}
                onControlStage={contentFactory.controlStage}
                onOpenStudio={() => setActiveView('cf-studio')}
                onSwitchToDemo={() => setDemoMode(true)}
                onSwitchToLive={() => setDemoMode(false)}
              />
            )}
            {activeView === 'cf-library' && (
              <ContentLibraryView
                readOnly={user.role === 'viewer'}
                source={contentFactory.snapshot.source}
                items={contentFactory.snapshot.library}
                onUpdateItem={contentFactory.updateLibraryItem}
                onDecideItem={contentFactory.decideLibraryItem}
                onOpenStudio={() => setActiveView('cf-studio')}
                onSwitchToDemo={() => setDemoMode(true)}
                onSwitchToLive={() => setDemoMode(false)}
              />
            )}
            {activeView === 'cf-calendar' && (
              <ContentCalendarView
                readOnly={user.role === 'viewer'}
                source={contentFactory.snapshot.source}
                items={contentFactory.snapshot.calendar}
                library={contentFactory.snapshot.library}
                integrations={contentFactory.snapshot.integrations}
                onCreateSchedule={contentFactory.createSchedule}
                onSwitchToDemo={() => setDemoMode(true)}
                onSwitchToLive={() => setDemoMode(false)}
              />
            )}
          </main>

          <ContextRail
            division={selectedDivision}
            divisions={displayedDivisions}
            agents={agents}
            providers={providers}
            messages={messages}
            artifactsByTask={artifactsByTask}
            usage={usage}
            compactOpen={contextOpen}
            onCloseCompact={() => setContextOpen(false)}
            onSelectChat={() => { setActiveView('chat'); setContextOpen(false); }}
            onSelectFinOps={() => { setActiveView('finops'); setContextOpen(false); }}
            contentFactory={{
              active: inContentFactory,
              mode: contentFactory.snapshot.source.mode,
              connectedCount: contentFactory.snapshot.integrations.filter((i) => i.status === 'connected').length,
              totalIntegrations: contentFactory.snapshot.integrations.length,
              activeJobsCount: contentFactory.snapshot.jobs.length,
              pendingLibraryCount: contentFactory.snapshot.library.filter((i) => i.approval_status === 'waiting_approval').length,
              onOpenIntegrations: () => { setActiveView('cf-integrations'); setContextOpen(false); },
              onOpenStudio: () => { setActiveView('cf-studio'); setContextOpen(false); },
            }}
          />
        </div>

        {/* Mobile Tactile Bottom Navigation */}
        <nav
          style={{ gridTemplateColumns: admin ? 'repeat(6,minmax(0,1fr))' : 'repeat(3,minmax(0,1fr))' }}
          className="app-mobile-nav grid gap-1.5 border-t neu-divider bg-neu px-2.5 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:hidden"
        >
          {mobileTabs
            .filter((t) => admin || t.id === 'chat' || t.id === 'finops' || t.id === 'cf-integrations')
            .map((tab) => {
              const Icon = tab.icon;
              const active =
                tab.id === 'cf-integrations' ? inContentFactory : activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  title={tab.title}
                  onClick={() => setActiveView(tab.id)}
                  className={`neu-btn-sm flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-mono font-medium ${
                    active ? 'neu-pressed text-neu-accent' : 'text-neu-secondary'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
        </nav>
      </div>

      {/* Pengaturan Notifikasi HP Modal */}
      <NotificationsModal
        open={admin && notifOpen}
        loading={loadingSettings}
        settings={notifSettings}
        loadError={settingsError}
        onRetry={handleOpenNotifications}
        onClose={() => setNotifOpen(false)}
        onSave={handleSaveNotifications}
      />

      {/* Extruded Toast Notification */}
      {toast && (
        <div
          role="status"
          className="neu-raised fixed bottom-24 right-4 z-50 flex max-w-xs items-center gap-2.5 rounded-2xl px-4 py-2.5 font-mono text-xs text-neu-primary md:bottom-5"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              toast.tone === 'success'
                ? 'led-emerald'
                : toast.tone === 'error'
                  ? 'led-rose'
                  : 'led-cyan'
            }`}
          />
          <span className="min-w-0 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-1 cursor-pointer text-neu-secondary hover:text-neu-primary"
            aria-label="Tutup notifikasi"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
