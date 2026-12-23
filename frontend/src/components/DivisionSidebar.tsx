import {
  Activity,
  CalendarDays,
  Clapperboard,
  Command,
  Film,
  Gauge,
  Hash,
  Link2,
  Plus,
  Sliders,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CreateDivisionPayload, Division } from '../types/api';
import { formatUsd } from '../lib/format';

export type AppView =
  | 'chat'
  | 'agents'
  | 'providers'
  | 'finops'
  | 'operations'
  | 'cf-integrations'
  | 'cf-studio'
  | 'cf-monitor'
  | 'cf-library'
  | 'cf-calendar';

export function isContentFactoryView(view: AppView): boolean {
  return view.startsWith('cf-');
}

interface DivisionSidebarProps {
  admin: boolean;
  divisions: Division[];
  selectedDivisionId: string | null;
  activeView: AppView;
  demoMode: boolean;
  healthStatus: 'online' | 'offline' | 'checking';
  apiBaseUrl: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectDivision: (id: string) => void;
  onSelectView: (view: AppView) => void;
  onCreateDivision: (payload: CreateDivisionPayload) => Promise<void>;
  onToggleDemoMode: (next: boolean) => void;
  onUpdateApiBaseUrl: (url: string) => void;
}

export function DivisionSidebar({ admin,
  divisions,
  selectedDivisionId,
  activeView,
  demoMode,
  healthStatus,
  apiBaseUrl,
  mobileOpen,
  onCloseMobile,
  onSelectDivision,
  onSelectView,
  onCreateDivision,
  onToggleDemoMode,
  onUpdateApiBaseUrl,
}: DivisionSidebarProps) {
  const [showNewDiv, setShowNewDiv] = useState(false);
  const [divName, setDivName] = useState('');
  const [divBudget, setDivBudget] = useState('100');
  const [creating, setCreating] = useState(false);

  const [showSettings, setShowSettings] = useState(false);
  const [urlDraft, setUrlDraft] = useState(apiBaseUrl);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!admin || !divName.trim() || creating) return;
    setCreating(true);
    try {
      await onCreateDivision({
        name: divName.trim(),
        monthly_budget_usd: Number(divBudget) || 50,
        is_active: true,
      });
      setDivName('');
      setDivBudget('100');
      setShowNewDiv(false);
    } catch {
      // App menampilkan kegagalan. Biarkan formulir terbuka.
    } finally {
      setCreating(false);
    }
  };

  const navItems: { id: AppView; label: string; icon: typeof Terminal }[] = [
    { id: 'chat', label: 'Ruang Chat', icon: Terminal },
    { id: 'agents', label: 'Agen AI', icon: Command },
    { id: 'providers', label: 'Provider & API Key', icon: Sliders },
    { id: 'operations', label: 'Kontrol divisi', icon: Workflow },
    { id: 'finops', label: 'Pantau Biaya', icon: Activity },
  ];

  const sidebarContent = (
    <div className="app-sidebar flex h-full w-72 flex-col border-r neu-divider bg-neu">
      {/* Console Brand Header */}
      <div className="flex items-center justify-between border-b neu-divider px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="brand-mark flex h-10 w-10 items-center justify-center rounded-xl text-white">
            <Command className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold tracking-tight text-neu-primary">
              Pusat Kendali AI
            </h1>
            <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] tracking-wider text-neu-secondary">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  demoMode
                    ? 'led-amber'
                    : healthStatus === 'online'
                      ? 'led-emerald'
                      : healthStatus === 'checking'
                        ? 'led-cyan animate-pulse'
                        : 'led-rose'
                }`}
              />
              <span>
                {demoMode
                  ? 'Mode Demo'
                  : healthStatus === 'online'
                    ? 'Server Aktif'
                    : healthStatus === 'checking'
                      ? 'Menghubungkan...'
                      : 'Server Mati'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setUrlDraft(apiBaseUrl);
              setShowSettings((s) => !s);
            }}
            className={`neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary ${
              showSettings ? 'neu-pressed text-neu-accent' : ''
            }`}
            title="Pengaturan Server"
          >
            <Sliders className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary md:hidden"
            aria-label="Tutup menu samping"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Recessed Connection Settings Drawer */}
      {showSettings && (
        <div className="border-b neu-divider px-4 py-3.5">
          <div className="neu-inset space-y-3 rounded-2xl p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Sumber Data
              </span>
              <button
                type="button"
                onClick={() => onToggleDemoMode(!demoMode)}
                className={`neu-btn-sm flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[10px] font-medium ${
                  demoMode ? 'neu-pressed text-neu-amber' : 'text-neu-emerald'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    demoMode ? 'led-amber' : 'led-emerald'
                  }`}
                />
                {demoMode ? 'DEMO' : 'LIVE'}
              </button>
            </div>
            <div>
              <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Alamat Server API
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  className="neu-input w-full rounded-xl px-2.5 py-1.5 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    onUpdateApiBaseUrl(urlDraft);
                    setShowSettings(false);
                  }}
                  className="neu-btn-sm shrink-0 rounded-xl px-3 py-1.5 font-mono text-[11px] font-medium text-neu-accent"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* Divisions Header */}
        <div className="mb-3 flex items-center justify-between px-1">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-neu-secondary">
            DIVISI
          </span>
          {admin && <button
            type="button"
            onClick={() => setShowNewDiv((v) => !v)}
            className={`neu-btn-sm flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[10px] font-medium text-neu-primary ${
              showNewDiv ? 'neu-pressed text-neu-accent' : ''
            }`}
          >
            <Plus className="h-3 w-3" />
            Tambah
          </button>}
        </div>

        {/* New Division Inset Panel */}
        {admin && showNewDiv && (
          <form onSubmit={handleCreate} className="neu-inset mb-4 space-y-2.5 rounded-2xl p-3">
            <input
              type="text"
              placeholder="Nama divisi (mis. Konten)"
              value={divName}
              onChange={(e) => setDivName(e.target.value)}
              className="neu-input w-full rounded-xl px-3 py-2 text-xs"
              autoFocus
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="1"
                step="1"
                placeholder="Batas biaya $/bulan"
                value={divBudget}
                onChange={(e) => setDivBudget(e.target.value)}
                className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={creating || !divName.trim()}
                title={!divName.trim() ? 'Isi nama divisi terlebih dahulu' : 'Simpan divisi'}
                className="neu-btn-sm shrink-0 rounded-xl px-3.5 py-2 font-mono text-xs font-medium text-neu-emerald"
              >
                {creating ? '...' : 'Buat'}
              </button>
            </div>
          </form>
        )}

        {/* Division Channels */}
        <div className="space-y-2.5">
          {divisions.length === 0 ? (
            <div className="neu-inset rounded-2xl px-3 py-5 text-center text-xs text-neu-secondary">
              {admin ? 'Belum ada divisi. Klik Tambah di atas.' : 'Belum ada divisi yang tersedia.'}
            </div>
          ) : (
            divisions.map((div) => {
              const selected = div.id === selectedDivisionId;
              const pending = div.pending_approvals_count ?? 0;
              return (
                <button
                  key={div.id}
                  type="button"
                  onClick={() => {
                    onSelectDivision(div.id);
                    onCloseMobile();
                  }}
                  className={`neu-btn-sm flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left ${
                    selected
                      ? 'neu-pressed text-neu-primary'
                      : 'text-neu-secondary hover:text-neu-primary'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Hash
                      className={`h-4 w-4 shrink-0 ${
                        selected ? 'text-neu-accent' : 'text-neu-muted'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-neu-primary">
                        {div.name}
                      </div>
                      <div className="font-mono text-[10px] text-neu-secondary">
                        Anggaran {formatUsd(div.monthly_budget_usd, 0)}/bln
                      </div>
                    </div>
                  </div>
                  {pending > 0 && (
                    <span
                      className="neu-static ml-2 flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold text-neu-amber"
                      title={`${pending} tugas menunggu persetujuan`}
                    >
                      <span className="led-amber h-1.5 w-1.5 rounded-full" />
                      {pending}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* AI Content Factory Navigation (Prioritizes Integrasi Akun first) */}
        <div className="mt-7">
          <div className="mb-3 px-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-neu-secondary">
            AI CONTENT FACTORY
          </div>
          <div className="space-y-2">
            {(
              [
                { id: 'cf-integrations', label: 'Integrasi Akun', icon: Link2 },
                { id: 'cf-studio', label: 'Content Studio', icon: Clapperboard },
                { id: 'cf-monitor', label: 'Production Monitor', icon: Gauge },
                { id: 'cf-library', label: 'Content Library', icon: Film },
                { id: 'cf-calendar', label: 'Content Calendar', icon: CalendarDays },
              ] as { id: AppView; label: string; icon: typeof Terminal }[]
            ).map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    onCloseMobile();
                  }}
                  className={`neu-btn-sm flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium ${
                    active
                      ? 'neu-pressed text-neu-primary'
                      : 'text-neu-secondary hover:text-neu-primary'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? 'text-neu-accent' : 'text-neu-muted'}`} />
                    {item.label}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${active ? 'led-cyan' : 'led-off'}`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Navigation Modules */}
        <div className="mt-7">
          <div className="mb-3 px-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-neu-secondary">
            MENU
          </div>
          <div className="space-y-2.5">
            {navItems.filter(t=>admin || t.id==="finops" || t.id==="chat").map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    onSelectView(item.id);
                    onCloseMobile();
                  }}
                  className={`neu-btn-sm flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium ${
                    active
                      ? 'neu-pressed text-neu-primary'
                      : 'text-neu-secondary hover:text-neu-primary'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? 'text-neu-accent' : 'text-neu-muted'}`} />
                    {item.label}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${active ? 'led-cyan' : 'led-off'}`}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden h-full md:block">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
