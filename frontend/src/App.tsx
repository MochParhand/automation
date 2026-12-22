import { Operations } from './components/Operations';
import { Workflow } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Command,
  Home,
  Menu,
  Moon,
  Sliders,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { api, getApiBaseUrl, setApiBaseUrl } from './lib/api';
import { DEFAULT_TOOLS, mockApi } from './lib/mockStore';
import { formatUsd } from './lib/format';
import type {
  Agent,
  AvailableTool,
  ChatMessageTask,
  CreateAgentPayload,
  CreateDivisionPayload,
  CreateProviderPayload,
  Division,
  LlmProvider,
  NotificationSettings,
  SendCommandPayload,
  TaskActionType,
  TaskArtifact,
  TestLlmPayload,
  UpdateAgentPayload,
  UpdateProviderPayload,
  UpdateSettingsPayload,
  UsageSummary,
} from './types/api';
import { DivisionSidebar, type AppView } from './components/DivisionSidebar';
import { GroupChatView } from './components/GroupChatView';
import { AgentsView } from './components/AgentsView';
import { ProvidersView } from './components/ProvidersView';
import { FinOpsView } from './components/FinOpsView';
import { NotificationsModal } from './components/NotificationsModal';
import { Account, type User } from './components/Access';
import { ContextRail } from './components/ContextRail';

export function App({user}: {user: User}) {
  const admin = user.role === 'admin';
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('acc_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [demoMode, setDemoMode] = useState(false);
  const [healthStatus, setHealthStatus] = useState<'online' | 'offline' | 'checking'>('checking');
  const [apiBaseUrlState, setApiBaseUrlState] = useState(getApiBaseUrl());

  const [activeView, setActiveView] = useState<AppView>('chat');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [divisions, setDivisions] = useState<Division[]>([]);
  const [selectedDivisionId, setSelectedDivisionId] = useState<string | null>(null);
  const [providers, setProviders] = useState<LlmProvider[]>([]);
  const [availableTools, setAvailableTools] = useState<AvailableTool[]>(DEFAULT_TOOLS);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [messages, setMessages] = useState<ChatMessageTask[]>([]);
  const [artifactsByTask, setArtifactsByTask] = useState<Record<string, TaskArtifact[]>>({});
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifSettings, setNotifSettings] = useState<NotificationSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);

  const [loadingFeed, setLoadingFeed] = useState(false);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
      setToast({ message, tone });
      setTimeout(() => {
        setToast((curr) => (curr?.message === message ? null : curr));
      }, 3600);
    },
    [],
  );

  const loadBootstrap = useCallback(async () => {
    try {
      if (demoMode) {
        const [divs, provs, summary, tools] = await Promise.all([
          mockApi.getDivisions(),
          mockApi.getProviders(),
          mockApi.getUsageSummary(),
          mockApi.getTools(),
        ]);
        setDivisions(divs);
        setProviders(provs);
        setUsage(summary);
        setAvailableTools(tools.length > 0 ? tools : DEFAULT_TOOLS);
        setSelectedDivisionId((curr) =>
          curr && divs.some((d) => d.id === curr) ? curr : (divs[0]?.id ?? null),
        );
        return;
      }

      setHealthStatus('checking');
      await api.health();
      setHealthStatus('online');

      const [divs, provs, summary, tools] = await Promise.all([
        api.getDivisions(),
        admin ? api.getProviders() : Promise.resolve([]),
        api.getUsageSummary().catch(() => null),
        api.getTools().catch(() => DEFAULT_TOOLS),
      ]);
      setDivisions(divs);
      setProviders(provs);
      if (summary) setUsage(summary);
      setAvailableTools(tools.length > 0 ? tools : DEFAULT_TOOLS);
      setSelectedDivisionId((curr) =>
        curr && divs.some((d) => d.id === curr) ? curr : (divs[0]?.id ?? null),
      );
    } catch {
      setHealthStatus('offline');
    }
  }, [demoMode]);

  const loadArtifactsForMessages = useCallback(
    async (taskList: ChatMessageTask[]) => {
      const eligible = taskList.filter(
        (m) =>
          m.status === 'waiting_approval' ||
          m.status === 'approved' ||
          m.status === 'rejected' ||
          m.status === 'failed',
      );
      if (eligible.length === 0) {
        setArtifactsByTask({});
        return;
      }
      const entries = await Promise.all(
        eligible.map(async (m) => {
          try {
            const list = demoMode
              ? await mockApi.getTaskArtifacts(m.task_id)
              : await api.getTaskArtifacts(m.task_id);
            return [m.task_id, list] as const;
          } catch {
            return [m.task_id, [] as TaskArtifact[]] as const;
          }
        }),
      );
      setArtifactsByTask(Object.fromEntries(entries));
    },
    [demoMode],
  );

  const loadDivisionData = useCallback(
    async (divisionId: string, notifySync = false) => {
      setLoadingFeed(true);
      try {
        if (demoMode) {
          const [divAgents, divMessages] = await Promise.all([
            mockApi.getAgents(divisionId),
            mockApi.getDivisionMessages(divisionId),
          ]);
          setAgents(divAgents);
          setMessages(divMessages);
          void loadArtifactsForMessages(divMessages);
        } else {
          const [divAgents, divMessages] = await Promise.all([
            api.getAgents(divisionId),
            api.getDivisionMessages(divisionId),
          ]);
          setAgents(divAgents);
          setMessages(divMessages);
          void loadArtifactsForMessages(divMessages);
        }
        if (notifySync) showToast('Data berhasil disegarkan', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Gagal memuat data divisi', 'error');
      } finally {
        setLoadingFeed(false);
      }
    },
    [demoMode, showToast, loadArtifactsForMessages],
  );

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
    loadBootstrap();
  }, [loadBootstrap, apiBaseUrlState]);

  useEffect(() => {
    if (selectedDivisionId) {
      loadDivisionData(selectedDivisionId);
    } else {
      setAgents([]);
      setMessages([]);
    }
  }, [selectedDivisionId, loadDivisionData]);

  // Auto-poll messages & divisions every 4s in Live Chat mode
  useEffect(() => {
    if (demoMode || healthStatus !== 'online' || !selectedDivisionId || activeView !== 'chat') {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const [divMessages, divs] = await Promise.all([
          api.getDivisionMessages(selectedDivisionId),
          api.getDivisions(),
        ]);
        setMessages(divMessages);
        setDivisions(divs);
        void loadArtifactsForMessages(divMessages);
      } catch {
        // Ignore transient poll failures
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [demoMode, healthStatus, selectedDivisionId, activeView, loadArtifactsForMessages]);

  const handleCreateDivision = async (payload: CreateDivisionPayload) => {
    try {
      const created = demoMode
        ? await mockApi.createDivision(payload)
        : await api.createDivision(payload);
      const divs = demoMode ? await mockApi.getDivisions() : await api.getDivisions();
      setDivisions(divs);
      setSelectedDivisionId(created.id);
      showToast(`Divisi "${created.name}" berhasil dibuat`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membuat divisi', 'error');
    }
  };

  const handleSendCommand = async (payload: SendCommandPayload) => {
    if (!selectedDivisionId) return;
    try {
      if (demoMode) {
        await mockApi.sendCommand(selectedDivisionId, payload);
      } else {
        await api.sendCommand(selectedDivisionId, payload);
      }
      await loadDivisionData(selectedDivisionId);
      const divs = demoMode ? await mockApi.getDivisions() : await api.getDivisions();
      setDivisions(divs);
      showToast('Perintah masuk antrean', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengirim perintah', 'error');
    }
  };

  const handleTaskAction = async (
    taskId: string,
    action: TaskActionType,
    feedback?: string,
  ) => {
    if (!selectedDivisionId) return;
    try {
      if (demoMode) {
        await mockApi.performTaskAction(taskId, { action, feedback });
      } else {
        await api.performTaskAction(taskId, { action, feedback });
      }
      await loadDivisionData(selectedDivisionId);
      const divs = demoMode ? await mockApi.getDivisions() : await api.getDivisions();
      setDivisions(divs);
      showToast(
        action === 'approve'
          ? 'Tugas disetujui'
          : action === 'revise'
            ? 'Revisi dikirim ulang ke antrean'
            : 'Tugas ditolak',
        action === 'reject' ? 'info' : 'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memproses tindakan', 'error');
    }
  };

  const handleCreateAgent = async (payload: CreateAgentPayload) => {
    try {
      if (demoMode) {
        await mockApi.createAgent(payload);
      } else {
        await api.createAgent(payload);
      }
      if (selectedDivisionId) await loadDivisionData(selectedDivisionId);
      showToast(`Agen @${payload.name} berhasil dibuat`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal membuat agen', 'error');
    }
  };

  const handleUpdateAgent = async (id: string, payload: UpdateAgentPayload) => {
    try {
      if (demoMode) {
        await mockApi.updateAgent(id, payload);
      } else {
        await api.updateAgent(id, payload);
      }
      if (selectedDivisionId) await loadDivisionData(selectedDivisionId);
      showToast('Pengaturan agen diperbarui', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memperbarui agen', 'error');
    }
  };

  const handleCreateProvider = async (payload: CreateProviderPayload) => {
    try {
      if (demoMode) {
        await mockApi.createProvider(payload);
      } else {
        await api.createProvider(payload);
      }
      const provs = demoMode ? await mockApi.getProviders() : await api.getProviders();
      setProviders(provs);
      showToast(`Provider "${payload.name}" berhasil disimpan`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menambahkan provider', 'error');
    }
  };

  const handleUpdateProvider = async (id: string, payload: UpdateProviderPayload) => {
    try {
      if (demoMode) {
        await mockApi.updateProvider(id, payload);
      } else {
        await api.updateProvider(id, payload);
      }
      const provs = demoMode ? await mockApi.getProviders() : await api.getProviders();
      setProviders(provs);
      showToast(
        payload.api_key ? 'API Key berhasil diganti' : 'Provider berhasil diperbarui',
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memperbarui provider', 'error');
      throw err;
    }
  };

  const handleDeleteProvider = async (id: string) => {
    try {
      if (demoMode) {
        await mockApi.deleteProvider(id);
      } else {
        await api.deleteProvider(id);
      }
      const provs = demoMode ? await mockApi.getProviders() : await api.getProviders();
      setProviders(provs);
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
    setNotifOpen(true);
    setLoadingSettings(true);
    try {
      const data = demoMode ? await mockApi.getSettings() : await api.getSettings();
      setNotifSettings(data);
    } catch {
      setNotifSettings({
        telegram_bot_token_masked: null,
        telegram_chat_id: '',
        notification_webhook_url: '',
      });
    } finally {
      setLoadingSettings(false);
    }
  };

  const handleSaveNotifications = async (payload: UpdateSettingsPayload) => {
    try {
      const saved = demoMode
        ? await mockApi.updateSettings(payload)
        : await api.updateSettings(payload);
      setNotifSettings(saved);
      showToast('Pengaturan notifikasi tersimpan', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan notifikasi', 'error');
      throw err;
    }
  };

  const selectedDivision = divisions.find((d) => d.id === selectedDivisionId) ?? null;

  const mobileTabs: { id: AppView; label: string; title: string; icon: typeof Terminal }[] = [
    { id: 'chat', label: 'Chat', title: 'Ruang Chat', icon: Terminal },
    { id: 'agents', label: 'Agen', title: 'Agen AI', icon: Command },
    { id: 'providers', label: 'API Key', title: 'Provider & API Key', icon: Sliders },
    { id: 'operations', label: 'Kontrol', title: 'Kontrol divisi', icon: Workflow },
    { id: 'finops', label: 'Biaya', title: 'Pantau Biaya', icon: Activity },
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
    operations: {title:'Kontrol divisi', detail:'Atur alur agen, batasi biaya, dan tinjau aktivitas.'},
    finops: {
      title: 'Biaya AI tetap terkendali.',
      detail: 'Pantau pemakaian dan anggaran setiap divisi secara jelas.',
    },
  }[activeView];

  const openLanding = () => window.location.assign('/');

  return (
    <div className="app-shell flex h-dvh w-full overflow-hidden bg-neu text-neu-primary">
      <DivisionSidebar admin={admin}
        divisions={divisions}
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
          setApiBaseUrlState(url);
          setDemoMode(false);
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
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-neu-accent">
                Workspace / {activeView === 'chat' ? 'Ruang Chat' : activeView === 'agents' ? 'Agen AI' : activeView === 'providers' ? 'Provider' : activeView === 'operations' ? 'Kontrol' : 'Biaya'}
              </span>
              <span className="truncate text-sm font-bold tracking-tight text-neu-primary sm:text-base">
                {selectedDivision ? selectedDivision.name : 'Pusat Kendali AI'}
              </span>
            </div>
          </div>

          {/* Raised Neumorphic Top Status Pill */}
          <div className="neu-raised-sm flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 sm:gap-2.5">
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
                {healthStatus === 'online'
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
              className="cursor-default select-none font-mono text-xs font-semibold text-neu-primary"
              title="Perkiraan biaya AI hari ini"
            >
              {formatUsd(todayCost)}
              <span className="ml-1 hidden text-[10px] font-normal text-neu-secondary sm:inline">
                /hari
              </span>
            </div>

            <span className="h-3.5 w-px bg-neu-sep" />

            <Account user={user} />
            <button
              type="button"
              hidden={!admin} onClick={handleOpenNotifications}
              className={`neu-btn-sm flex h-6 w-6 items-center justify-center rounded-full text-neu-secondary hover:text-neu-primary ${
                notifOpen ? 'neu-pressed text-neu-accent' : ''
              }`}
              title="Pengaturan Notifikasi HP"
              aria-label="Pengaturan Notifikasi HP"
            >
              <Bell className="h-3.5 w-3.5" />
            </button>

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

        {/* Active Module Workspace + Right Context Rail (Variant 1 3-Column Command Layout) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="app-main min-h-0 min-w-0 flex-1 overflow-hidden">
            {activeView === 'chat' && (
              <GroupChatView role={user.role}
                division={selectedDivision}
                agents={agents}
                messages={messages}
                artifactsByTask={artifactsByTask}
                loading={loadingFeed}
                onRefresh={() => selectedDivisionId && loadDivisionData(selectedDivisionId, true)}
                onSendCommand={handleSendCommand}
                onTaskAction={handleTaskAction}
                onNavigateToAgents={() => setActiveView('agents')}
                onNotify={showToast}
              />
            )}
            {activeView === 'agents' && (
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
            {activeView === 'providers' && (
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
                if (selectedDivisionId) await loadDivisionData(selectedDivisionId);
              }} />)}
            {activeView === 'finops' && (
              <FinOpsView
                usage={usage}
                loading={loadingUsage}
                onRefresh={() => loadUsage(true)}
              />
            )}
          </main>

          <ContextRail
            division={selectedDivision}
            divisions={divisions}
            agents={agents}
            providers={providers}
            messages={messages}
            artifactsByTask={artifactsByTask}
            usage={usage}
            onSelectChat={() => setActiveView('chat')}
            onSelectFinOps={() => setActiveView('finops')}
          />
        </div>

        {/* Mobile Tactile Bottom Navigation */}
        <nav style={{gridTemplateColumns:admin?"repeat(5,minmax(0,1fr))":"1fr 1fr"}} className="app-mobile-nav grid gap-2 border-t neu-divider bg-neu px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:hidden">
          {mobileTabs.filter(t=>admin || t.id==="chat" || t.id==="finops").map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.id;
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
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Pengaturan Notifikasi HP Modal */}
      <NotificationsModal
        open={notifOpen}
        loading={loadingSettings}
        settings={notifSettings}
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
          <span className="truncate">{toast.message}</span>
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
