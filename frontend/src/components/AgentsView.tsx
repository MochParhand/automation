import { useState } from 'react';
import {
  Check,
  Clock,
  Code2,
  Command,
  Edit3,
  Film,
  GitBranch,
  Loader2,
  Plus,
  Save,
  Scissors,
  Search,
  Sliders,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import type {
  Agent,
  AvailableTool,
  CreateAgentPayload,
  Division,
  LlmProvider,
  UpdateAgentPayload,
} from '../types/api';

const TOOL_DESCRIPTIONS_ID: Record<string, string> = {
  web_search: 'Cari data terbaru di internet',
  http_get_summary: 'Baca & rangkum isi halaman web',
  webhook_post: 'Kirim data ke n8n / Make / Webhook luar',
  workspace_write_file: 'Tulis & buat file kode proyek di folder sandbox',
  workspace_run_command: 'Jalankan build, test, atau FFmpeg di folder sandbox',
  render_short_video: 'Render video pendek .mp4 otomatis via FFmpeg',
  youtube_upload: 'Auto-upload video hasil render ke YouTube',
};

interface AgentPreset {
  id: string;
  label: string;
  subtitle: string;
  icon: typeof Code2;
  name: string;
  role: string;
  system_prompt: string;
  allowed_tools: string[];
}

const AGENT_PRESETS: AgentPreset[] = [
  {
    id: 'viral-analyst',
    label: 'Analis Tren Viral',
    subtitle: 'Cari tren & beri skor potensi FYP',
    icon: Search,
    name: 'RisetViral',
    role: 'Analis Tren & Ide Viral',
    system_prompt:
      'Kamu adalah analis konten viral YouTube Shorts, TikTok, dan Reels. Gunakan web_search untuk mencari topik atau berita yang sedang ramai dibicarakan hari ini. Sajikan 3 kandidat topik terbaik lengkap dengan Skor Viral 1-10, alasan kenapa bisa FYP, ide hook 3 detik pertama, dan pilih 1 pemenang terbaik untuk langsung dibuat videonya.',
    allowed_tools: ['web_search', 'http_get_summary'],
  },
  {
    id: 'clipper',
    label: 'Clipper Hunter',
    subtitle: 'Cari momen podcast/video layak klip',
    icon: Scissors,
    name: 'ClipperHunter',
    role: 'Pencari Momen Viral & Analis Klip',
    system_prompt:
      'Kamu adalah clipper profesional yang ahli mencari potongan podcast, wawancara, atau video panjang yang sedang viral. Gunakan web_search dan http_get_summary untuk menemukan 3 kandidat terbaik, analisis emosi/retensinya untuk klip 30-60 detik, beri skor 1-10, dan tulis saran teks layar pembukanya.',
    allowed_tools: ['web_search', 'http_get_summary'],
  },
  {
    id: 'coding',
    label: 'Agen Coding Aplikasi',
    subtitle: 'Tulis file & jalankan build otomatis',
    icon: Code2,
    name: 'DevBuilder',
    role: 'Pengembang Aplikasi Otomatis',
    system_prompt:
      'Kamu adalah engineer aplikasi yang rapi dan teliti. Tulis kode lengkap ke folder sandbox menggunakan workspace_write_file, lalu uji build/syntax menggunakan workspace_run_command dan laporkan ringkasan file yang berhasil dibuat.',
    allowed_tools: ['workspace_write_file', 'workspace_run_command'],
  },
  {
    id: 'video',
    label: 'Agen Pembuat Video Shorts',
    subtitle: 'Riset tren & render .mp4 otomatis',
    icon: Film,
    name: 'VideoMaker',
    role: 'Produser Video Shorts AI',
    system_prompt:
      'Kamu adalah produser konten video pendek (YouTube Shorts / Reels / TikTok). Riset topik terbaru dengan web_search, susun naskah singkat 30-45 detik beserta judul & hashtag, lalu render file video output.mp4 menggunakan render_short_video untuk ditinjau sebelum diunggah.',
    allowed_tools: ['web_search', 'render_short_video'],
  },
  {
    id: 'upload',
    label: 'Agen Auto-Upload Konten',
    subtitle: 'Terbitkan video setelah disetujui',
    icon: Upload,
    name: 'AutoPublisher',
    role: 'Penerbit & Uploader Konten',
    system_prompt:
      'Kamu adalah agen penerbit konten otomatis. Setelah video disetujui operator, unggah file video hasil render beserta judul, deskripsi SEO, dan tag menggunakan youtube_upload atau kirim ke pipeline publikasi via webhook_post.',
    allowed_tools: ['youtube_upload', 'webhook_post'],
  },
];

interface AgentsViewProps {
  division: Division | null;
  agents: Agent[];
  providers: LlmProvider[];
  availableTools: AvailableTool[];
  onCreateAgent: (payload: CreateAgentPayload) => Promise<void>;
  onUpdateAgent: (id: string, payload: UpdateAgentPayload) => Promise<void>;
  onNavigateToProviders: () => void;
}

interface AgentFormState {
  name: string;
  role: string;
  system_prompt: string;
  primary_provider_id: string;
  fallback_provider_id: string;
  next_agent_id: string;
  allowed_tools: string[];
  schedule_cron: string;
  is_active: boolean;
}

export function AgentsView({
  division,
  agents,
  providers,
  availableTools,
  onCreateAgent,
  onUpdateAgent,
  onNavigateToProviders,
}: AgentsViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const defaultProviderId = providers[0]?.id ?? '';

  const emptyForm = (): AgentFormState => ({
    name: '',
    role: '',
    system_prompt: '',
    primary_provider_id: defaultProviderId,
    fallback_provider_id: '',
    next_agent_id: '',
    allowed_tools: [],
    schedule_cron: '',
    is_active: true,
  });

  const [form, setForm] = useState<AgentFormState>(emptyForm);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setShowCreate(true);
  };

  const openEdit = (agent: Agent) => {
    setShowCreate(false);
    setEditingId(agent.id);
    setForm({
      name: agent.name,
      role: agent.role,
      system_prompt: agent.system_prompt,
      primary_provider_id: agent.primary_provider_id,
      fallback_provider_id: agent.fallback_provider_id ?? '',
      next_agent_id: agent.next_agent_id ?? '',
      allowed_tools: Array.isArray(agent.allowed_tools) ? [...agent.allowed_tools] : [],
      schedule_cron: agent.schedule_cron ?? '',
      is_active: agent.is_active,
    });
  };

  const toggleTool = (toolName: string) => {
    setForm((prev) => {
      const exists = prev.allowed_tools.includes(toolName);
      return {
        ...prev,
        allowed_tools: exists
          ? prev.allowed_tools.filter((t) => t !== toolName)
          : [...prev.allowed_tools, toolName],
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!division || !form.name.trim() || !form.primary_provider_id || saving) return;
    setSaving(true);
    const tools = form.allowed_tools;

    try {
      if (editingId) {
        await onUpdateAgent(editingId, {
          name: form.name.trim(),
          role: form.role.trim(),
          system_prompt: form.system_prompt.trim(),
          primary_provider_id: form.primary_provider_id,
          fallback_provider_id: form.fallback_provider_id || null,
          next_agent_id: form.next_agent_id || null,
          allowed_tools: tools,
          schedule_cron: form.schedule_cron.trim() || null,
          is_active: form.is_active,
        });
        setEditingId(null);
      } else {
        await onCreateAgent({
          division_id: division.id,
          name: form.name.trim(),
          role: form.role.trim(),
          system_prompt: form.system_prompt.trim(),
          primary_provider_id: form.primary_provider_id,
          fallback_provider_id: form.fallback_provider_id || null,
          next_agent_id: form.next_agent_id || null,
          allowed_tools: tools,
          schedule_cron: form.schedule_cron.trim() || null,
          is_active: form.is_active,
        });
        setShowCreate(false);
      }
    } catch {
      // App menampilkan kegagalan. Biarkan formulir terbuka.
    } finally {
      setSaving(false);
    }
  };

  if (!division) {
    return (
      <div className="flex h-full items-center justify-center bg-neu p-6 text-sm text-neu-secondary">
        Pilih divisi terlebih dahulu untuk mengelola Agen AI.
      </div>
    );
  }

  const providerMap = new Map(providers.map((p) => [p.id, p]));
  const agentMap = new Map(agents.map((a) => [a.id, a]));

  const applyPreset = (preset: AgentPreset) => {
    setForm((prev) => ({
      ...prev,
      name: preset.name,
      role: preset.role,
      system_prompt: preset.system_prompt,
      allowed_tools: [...preset.allowed_tools],
    }));
  };

  const renderForm = (title: string, onCancel: () => void) => (
    <form onSubmit={handleSave} className="neu-raised rounded-2xl p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neu-primary">
          {title}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Template 1-Klik ("Resep Agen") saat membuat agen baru */}
      {!editingId && (
        <div className="mb-5">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Template Cepat (Resep Agen 1-Klik)
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {AGENT_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const active = form.name === preset.name && form.role === preset.role;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={`neu-btn-sm flex items-start gap-2.5 rounded-xl p-3 text-left ${
                    active ? 'neu-pressed' : ''
                  }`}
                >
                  <div className="neu-static mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-neu-accent">
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neu-primary">{preset.label}</div>
                    <p className="mt-0.5 text-[11px] leading-snug text-neu-secondary">
                      {preset.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Nama Agen *
          </label>
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="mis. AsistenIT"
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          />
        </div>
        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Peran / Tugas *
          </label>
          <input
            required
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            placeholder="mis. Analis Server & Insiden"
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Instruksi Dasar (System Prompt) *
          </label>
          <textarea
            required
            rows={3}
            value={form.system_prompt}
            onChange={(e) => setForm({ ...form, system_prompt: e.target.value })}
            placeholder="Jelaskan gaya kerja, aturan, dan format jawaban agen..."
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          />
        </div>

        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Provider AI Utama *
          </label>
          <select
            required
            value={form.primary_provider_id}
            onChange={(e) => setForm({ ...form, primary_provider_id: e.target.value })}
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          >
            <option value="">Pilih provider...</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id} className="bg-neu">
                {p.name} ({p.model_name})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Provider Cadangan (Fallback)
          </label>
          <select
            value={form.fallback_provider_id}
            onChange={(e) => setForm({ ...form, fallback_provider_id: e.target.value })}
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          >
            <option value="" className="bg-neu">
              Tidak ada
            </option>
            {providers.map((p) => (
              <option key={p.id} value={p.id} className="bg-neu">
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Teruskan ke Agen Berikutnya (Saat Disetujui)
          </label>
          <select
            value={form.next_agent_id}
            onChange={(e) => setForm({ ...form, next_agent_id: e.target.value })}
            className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
          >
            <option value="" className="bg-neu">
              Tidak diteruskan
            </option>
            {agents
              .filter((a) => a.id !== editingId)
              .map((a) => (
                <option key={a.id} value={a.id} className="bg-neu">
                  @{a.name} ({a.role})
                </option>
              ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Jadwal Otomatis (Cron)
          </label>
          <input
            value={form.schedule_cron}
            onChange={(e) => setForm({ ...form, schedule_cron: e.target.value })}
            placeholder="mis. 0 */6 * * *"
            className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-2 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
            Alat yang Diizinkan (Pilih sesuai kebutuhan)
          </label>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {(() => {
              const knownNames = new Set(availableTools.map((t) => t.name));
              const mergedTools: AvailableTool[] = [
                ...availableTools.map((t) => ({
                  name: t.name,
                  description: TOOL_DESCRIPTIONS_ID[t.name] || t.description || 'Alat tambahan agen',
                })),
                ...form.allowed_tools
                  .filter((name) => !knownNames.has(name))
                  .map((name) => ({
                    name,
                    description: TOOL_DESCRIPTIONS_ID[name] || 'Alat kustom tersimpan',
                  })),
              ];

              return mergedTools.map((tool) => {
                const selected = form.allowed_tools.includes(tool.name);
                return (
                  <button
                    key={tool.name}
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    onClick={() => toggleTool(tool.name)}
                    className={`neu-btn-sm flex items-start gap-2.5 rounded-xl p-3 text-left ${
                      selected ? 'neu-pressed' : ''
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                        selected
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-neu-emerald'
                          : 'neu-divider text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            selected ? 'led-emerald' : 'led-off'
                          }`}
                        />
                        <span className="truncate font-mono text-[11px] font-semibold text-neu-primary">
                          {tool.name}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-neu-secondary">
                        {tool.description}
                      </p>
                    </div>
                  </button>
                );
              });
            })()}
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between border-t neu-divider pt-4">
        {/* Tactile Hardware Toggle for Form Active State */}
        <button
          type="button"
          onClick={() => setForm({ ...form, is_active: !form.is_active })}
          className="flex cursor-pointer items-center gap-3 text-xs text-neu-primary"
        >
          <span className="neu-inset relative flex h-6 w-12 items-center rounded-full px-1">
            <span
              className={`neu-raised-sm flex h-4 w-4 items-center justify-center rounded-full transition-transform duration-200 ${
                form.is_active ? 'translate-x-6' : 'translate-x-0'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  form.is_active ? 'led-emerald' : 'led-off'
                }`}
              />
            </span>
          </span>
          <span className="font-mono text-[11px] uppercase tracking-wider text-neu-secondary">
            {form.is_active ? 'Aktif' : 'Nonaktif'}
          </span>
        </button>

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="neu-btn-sm rounded-xl px-4 py-2 font-mono text-xs text-neu-secondary hover:text-neu-primary"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || providers.length === 0}
            title={
              providers.length === 0
                ? 'Tambahkan provider AI terlebih dahulu'
                : 'Simpan agen'
            }
            className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-neu-accent"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {saving ? 'Menyimpan...' : 'Simpan Agen'}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="h-full overflow-y-auto bg-neu p-4 sm:p-6">
      <div className="mx-auto max-w-4xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neu-primary">
              Agen AI di #{division.name}
            </h2>
            <p className="text-xs text-neu-secondary">
              Atur pilihan provider AI, cadangan otomatis, jadwal cron, dan estafet antar agen
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-neu-accent"
          >
            <Plus className="h-4 w-4" />
            Buat Agen
          </button>
        </div>

        {showCreate && renderForm('Buat Agen AI Baru', () => setShowCreate(false))}
        {editingId && renderForm('Ubah Pengaturan Agen', () => setEditingId(null))}

        {/* Actionable Empty State when 0 agents */}
        {agents.length === 0 && !showCreate && (
          <div className="neu-inset rounded-2xl p-8 text-center">
            <Command className="mx-auto mb-3 h-7 w-7 text-neu-secondary" />
            <h3 className="text-sm font-semibold text-neu-primary">
              Belum Ada Agen di #{division.name}
            </h3>
            {providers.length === 0 ? (
              <>
                <p className="mt-1.5 text-xs text-neu-secondary">
                  Tambahkan Provider AI & API Key terlebih dahulu sebelum membuat agen pertama.
                </p>
                <button
                  type="button"
                  onClick={onNavigateToProviders}
                  className="neu-btn mx-auto mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-accent"
                >
                  <Sliders className="h-4 w-4" />
                  Tambah Provider & API Key
                </button>
              </>
            ) : (
              <>
                <p className="mt-1.5 text-xs text-neu-secondary">
                  Buat agen AI lengkap dengan instruksi dasar, pilihan provider, dan jadwal otomatis.
                </p>
                <button
                  type="button"
                  onClick={openCreate}
                  className="neu-btn mx-auto mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-accent"
                >
                  <Plus className="h-4 w-4" />
                  Buat Agen Pertama
                </button>
              </>
            )}
          </div>
        )}

        {/* Agent Cards Grid */}
        <div className="grid gap-5 sm:grid-cols-2">
          {agents.map((agent) => {
            const primary = providerMap.get(agent.primary_provider_id);
            const fallback = agent.fallback_provider_id
              ? providerMap.get(agent.fallback_provider_id)
              : null;
            const nextAgent = agent.next_agent_id ? agentMap.get(agent.next_agent_id) : null;

            return (
              <div
                key={agent.id}
                className="neu-raised flex flex-col justify-between rounded-2xl p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="neu-raised-sm flex h-10 w-10 items-center justify-center rounded-xl text-neu-accent">
                        <Command className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-neu-primary">
                          @{agent.name}
                        </h3>
                        <p className="text-xs text-neu-secondary">{agent.role}</p>
                      </div>
                    </div>

                    {/* Physical Recessed Toggle Switch + Edit */}
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={agent.is_active}
                        aria-label={`Aktifkan atau nonaktifkan ${agent.name}`}
                        onClick={() =>
                          void onUpdateAgent(agent.id, { is_active: !agent.is_active }).catch(() => undefined)
                        }
                        title={
                          agent.is_active
                            ? 'Aktif — klik untuk nonaktifkan'
                            : 'Nonaktif — klik untuk aktifkan'
                        }
                        className="neu-inset relative flex h-6 w-12 cursor-pointer items-center rounded-full px-1 transition-all"
                      >
                        <span
                          className={`neu-raised-sm flex h-4 w-4 items-center justify-center rounded-full transition-transform duration-200 ${
                            agent.is_active ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              agent.is_active ? 'led-emerald' : 'led-off'
                            }`}
                          />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEdit(agent)}
                        className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary"
                        title="Ubah pengaturan agen"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* System Prompt Excerpt in Inset Well */}
                  <div className="neu-inset mt-4 rounded-xl px-3.5 py-2.5">
                    <p className="line-clamp-2 text-xs leading-relaxed text-neu-secondary">
                      {agent.system_prompt}
                    </p>
                  </div>

                  {/* Routing & Schedule Specs */}
                  <div className="mt-4 space-y-2 text-xs">
                    <div className="flex items-center gap-2 text-neu-primary">
                      <Sliders className="h-3.5 w-3.5 shrink-0 text-neu-accent" />
                      <span className="truncate">
                        {primary?.name ?? 'Provider tidak ditemukan'}
                        {fallback ? (
                          <span className="text-neu-secondary"> → {fallback.name}</span>
                        ) : null}
                      </span>
                    </div>

                    {nextAgent && (
                      <div className="flex items-center gap-2 text-neu-emerald">
                        <GitBranch className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-mono text-[11px]">
                          Lanjut ke @{nextAgent.name}
                        </span>
                      </div>
                    )}

                    {agent.schedule_cron && (
                      <div className="flex items-center gap-2 text-neu-amber">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-mono text-[11px]">{agent.schedule_cron}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Allowed Tools */}
                {agent.allowed_tools && agent.allowed_tools.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t neu-divider pt-3.5">
                    <Terminal className="h-3.5 w-3.5 text-neu-secondary" />
                    {agent.allowed_tools.map((tool) => (
                      <span
                        key={tool}
                        className="neu-static rounded-lg px-2.5 py-0.5 font-mono text-[10px] text-neu-primary"
                      >
                        {tool}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
