import { useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plus,
  Save,
  Sliders,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdapterType,
  CreateProviderPayload,
  LlmProvider,
  TestLlmPayload,
  TestLlmResponse,
  UpdateProviderPayload,
} from '../types/api';
import { formatUsd } from '../lib/format';

interface ProvidersViewProps {
  providers: LlmProvider[];
  onCreateProvider: (payload: CreateProviderPayload) => Promise<void>;
  onUpdateProvider: (id: string, payload: UpdateProviderPayload) => Promise<void>;
  onDeleteProvider: (id: string) => Promise<void>;
  onTestLlm: (payload: TestLlmPayload) => Promise<TestLlmResponse>;
}

export function ProvidersView({
  providers,
  onCreateProvider,
  onUpdateProvider,
  onDeleteProvider,
  onTestLlm,
}: ProvidersViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);

  // Add Provider fields
  const [name, setName] = useState('');
  const [adapterType, setAdapterType] = useState<AdapterType>('openai_compatible');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [showAddKey, setShowAddKey] = useState(false);
  const [showAdvancedEnv, setShowAdvancedEnv] = useState(false);
  const [apiKeyEnvVar, setApiKeyEnvVar] = useState('');
  const [modelName, setModelName] = useState('gpt-4o-mini');
  const [inputCost, setInputCost] = useState('0.15');
  const [outputCost, setOutputCost] = useState('0.60');
  const [isFlatRate, setIsFlatRate] = useState(false);

  // Inline Edit / Rotate Key state per card
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editApiKey, setEditApiKey] = useState('');
  const [showEditKey, setShowEditKey] = useState(false);
  const [editModelName, setEditModelName] = useState('');
  const [editBaseUrl, setEditBaseUrl] = useState('');
  const [editEnvVar, setEditEnvVar] = useState('');
  const [showEditAdvanced, setShowEditAdvanced] = useState(false);
  const [updating, setUpdating] = useState(false);

  // LLM Tester state
  const [testProviderId, setTestProviderId] = useState<string>(providers[0]?.id ?? '');
  const [testSystem, setTestSystem] = useState('Kamu adalah asisten AI operasional yang ringkas.');
  const [testPrompt, setTestPrompt] = useState('Balas dengan OK dan 1 kalimat konfirmasi kesiapan.');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestLlmResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !modelName.trim() || saving) return;
    setSaving(true);
    try {
      const payload: CreateProviderPayload = {
        name: name.trim(),
        adapter_type: adapterType,
        base_url: baseUrl.trim(),
        model_name: modelName.trim(),
        input_cost_per_1m: isFlatRate ? 0 : Number(inputCost) || 0,
        output_cost_per_1m: isFlatRate ? 0 : Number(outputCost) || 0,
        is_flat_rate: isFlatRate,
        is_active: true,
      };
      if (apiKey.trim()) {
        payload.api_key = apiKey.trim();
      }
      if (apiKeyEnvVar.trim()) {
        payload.api_key_env_var = apiKeyEnvVar.trim();
      }

      await onCreateProvider(payload);
      setShowAdd(false);
      setName('');
      setApiKey('');
      setApiKeyEnvVar('');
      setShowAddKey(false);
      setShowAdvancedEnv(false);
    } catch {
      // App menampilkan kegagalan. Biarkan formulir terbuka.
    } finally {
      setSaving(false);
    }
  };

  const openEditKey = (provider: LlmProvider) => {
    if (editingId === provider.id) {
      setEditingId(null);
      return;
    }
    setEditingId(provider.id);
    setEditApiKey('');
    setShowEditKey(false);
    setEditModelName(provider.model_name);
    setEditBaseUrl(provider.base_url);
    setEditEnvVar(provider.api_key_env_var ?? '');
    setShowEditAdvanced(false);
  };

  const handleUpdateKey = async (e: React.FormEvent, providerId: string) => {
    e.preventDefault();
    if (updating) return;
    setUpdating(true);
    try {
      const payload: UpdateProviderPayload = {};
      if (editApiKey.trim()) {
        payload.api_key = editApiKey.trim();
      }
      if (showEditAdvanced) {
        if (editModelName.trim()) payload.model_name = editModelName.trim();
        if (editBaseUrl.trim()) payload.base_url = editBaseUrl.trim();
        payload.api_key_env_var = editEnvVar.trim() || null;
      }
      await onUpdateProvider(providerId, payload);
      setEditingId(null);
      setEditApiKey('');
    } catch {
      // Toast handled in App.tsx
    } finally {
      setUpdating(false);
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const pid = testProviderId || providers[0]?.id;
    if (!pid || !testPrompt.trim()) return;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const res = await onTestLlm({
        provider_id: pid,
        system_prompt: testSystem,
        prompt: testPrompt,
      });
      setTestResult(res);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Tes koneksi AI gagal');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-neu p-4 sm:p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neu-primary">Provider & API Key</h2>
            <p className="text-xs text-neu-secondary">
              Tempel & ganti API Key langsung dari sini, kelola layanan berbayar per token atau flat-rate
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className={`neu-btn-sm flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-neu-accent ${
              showAdd ? 'neu-pressed' : ''
            }`}
          >
            <Plus className="h-4 w-4" />
            Tambah Provider
          </button>
        </div>

        {/* Register Provider Form */}
        {showAdd && (
          <form onSubmit={handleCreate} className="neu-raised space-y-4 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neu-primary">
                Tambah Provider AI Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="neu-btn-sm flex h-7 w-7 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary"
                aria-label="Tutup form"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Nama Provider *
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="mis. Gemini 2.5 Flash"
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Tipe Adapter *
                </label>
                <select
                  value={adapterType}
                  onChange={(e) => setAdapterType(e.target.value as AdapterType)}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                >
                  <option value="openai_compatible" className="bg-neu">
                    openai_compatible
                  </option>
                  <option value="gemini" className="bg-neu">
                    gemini
                  </option>
                  <option value="claude" className="bg-neu">
                    claude
                  </option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Base URL *
                </label>
                <input
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Nama Model *
                </label>
                <input
                  required
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                />
              </div>

              {/* Password-type API Key field with Show/Hide toggle */}
              <div className="sm:col-span-2">
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  API Key
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type={showAddKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-... atau AIza... (disimpan aman & disamarkan)"
                    autoComplete="new-password"
                    className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAddKey((v) => !v)}
                    className={`neu-btn-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-neu-secondary hover:text-neu-primary ${
                      showAddKey ? 'neu-pressed text-neu-accent' : ''
                    }`}
                    title={showAddKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                    aria-label={showAddKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                  >
                    {showAddKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Collapsed Pengaturan Lanjutan / Env Var */}
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setShowAdvancedEnv((v) => !v)}
                  className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-neu-secondary hover:text-neu-primary"
                >
                  {showAdvancedEnv ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>Pengaturan Lanjutan / Env Var</span>
                </button>

                {showAdvancedEnv && (
                  <div className="neu-inset mt-2.5 rounded-xl p-3.5">
                    <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                      Nama Variabel Lingkungan (Env Var Cadangan — Opsional)
                    </label>
                    <input
                      value={apiKeyEnvVar}
                      onChange={(e) => setApiKeyEnvVar(e.target.value)}
                      placeholder="mis. OPENAI_API_KEY"
                      className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Flat-Rate Toggle */}
              <div className="flex items-center sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setIsFlatRate((v) => !v)}
                  className="flex cursor-pointer items-center gap-3 text-xs text-neu-primary"
                >
                  <span className="neu-inset relative flex h-6 w-12 items-center rounded-full px-1">
                    <span
                      className={`neu-raised-sm flex h-4 w-4 items-center justify-center rounded-full transition-transform duration-200 ${
                        isFlatRate ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isFlatRate ? 'led-emerald' : 'led-off'
                        }`}
                      />
                    </span>
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-neu-secondary">
                    Tarif Tetap / Flat-Rate ($0/token)
                  </span>
                </button>
              </div>

              {!isFlatRate && (
                <>
                  <div>
                    <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                      Biaya Input / 1 Juta Token ($)
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={inputCost}
                      onChange={(e) => setInputCost(e.target.value)}
                      className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                      Biaya Output / 1 Juta Token ($)
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={outputCost}
                      onChange={(e) => setOutputCost(e.target.value)}
                      className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2.5 border-t neu-divider pt-4">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="neu-btn-sm rounded-xl px-4 py-2 font-mono text-xs text-neu-secondary hover:text-neu-primary"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-neu-emerald"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {saving ? 'Menyimpan...' : 'Simpan Provider'}
              </button>
            </div>
          </form>
        )}

        {/* Providers Cards */}
        {providers.length === 0 && !showAdd && (
          <div className="neu-inset rounded-2xl p-8 text-center">
            <Sliders className="mx-auto mb-3 h-7 w-7 text-neu-secondary" />
            <h3 className="text-sm font-semibold text-neu-primary">Belum Ada Provider AI</h3>
            <p className="mt-1.5 text-xs text-neu-secondary">
              Tambahkan provider AI (OpenAI, Gemini, atau Claude) beserta API Key-nya untuk mulai.
            </p>
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="neu-btn mx-auto mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-accent"
            >
              <Plus className="h-4 w-4" />
              Tambah Provider Pertama
            </button>
          </div>
        )}

        <div className="grid gap-5 sm:grid-cols-2">
          {providers.map((p) => {
            const isEditing = editingId === p.id;
            return (
              <div key={p.id} className="neu-raised rounded-2xl p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="neu-raised-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-neu-accent">
                      <Sliders className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-neu-primary">{p.name}</h3>
                      <p className="truncate font-mono text-[11px] text-neu-secondary">
                        {p.model_name}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteProvider(p.id)}
                    className="neu-btn-sm flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-rose"
                    title="Hapus provider"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Adapter & Pricing Badges (Static read-only) */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="neu-static rounded-full px-2.5 py-0.5 font-mono text-[10px] text-neu-secondary">
                    {p.adapter_type}
                  </span>
                  <span className="neu-static inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium text-neu-primary">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        p.is_flat_rate ? 'led-emerald' : 'led-cyan'
                      }`}
                    />
                    {p.is_flat_rate
                      ? 'Flat-Rate'
                      : `${formatUsd(p.input_cost_per_1m)} / ${formatUsd(p.output_cost_per_1m)} per 1M`}
                  </span>
                </div>

                {/* Masked Key & Quick Rotate Row */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="neu-static flex items-center gap-2 rounded-xl px-3 py-1.5 font-mono text-[11px]"
                    title="API Key tersimpan (disamarkan)"
                  >
                    <KeyRound
                      className={`h-3.5 w-3.5 shrink-0 ${
                        p.api_key_masked ? 'text-neu-emerald' : 'text-neu-secondary'
                      }`}
                    />
                    {p.api_key_masked ? (
                      <span className="font-semibold tracking-wider text-neu-primary">
                        {p.api_key_masked}
                      </span>
                    ) : p.api_key_env_var ? (
                      <span className="text-neu-secondary">env:{p.api_key_env_var}</span>
                    ) : (
                      <span className="text-neu-amber">Belum ada API Key</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditKey(p)}
                    className={`neu-btn-sm flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono text-[10px] font-semibold tracking-wider ${
                      isEditing
                        ? 'neu-pressed text-neu-accent'
                        : 'text-neu-primary hover:text-neu-accent'
                    }`}
                  >
                    <KeyRound className="h-3 w-3" />
                    {isEditing ? 'Tutup' : 'Ganti API Key'}
                  </button>
                </div>

                {/* Endpoint URL Info */}
                <div className="mt-3 truncate font-mono text-[10px] text-neu-secondary">
                  {p.base_url}
                  {p.api_key_masked && p.api_key_env_var ? ` • cadangan:${p.api_key_env_var}` : ''}
                </div>

                {/* Inline Key Rotation / Edit Panel (PATCH /api/v1/providers/:id) */}
                {isEditing && (
                  <form
                    onSubmit={(e) => handleUpdateKey(e, p.id)}
                    className="neu-inset mt-4 space-y-3 rounded-xl p-3.5"
                  >
                    <div>
                      <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                        API Key Baru
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type={showEditKey ? 'text' : 'password'}
                          value={editApiKey}
                          onChange={(e) => setEditApiKey(e.target.value)}
                          placeholder="Tempel API Key baru di sini..."
                          autoComplete="new-password"
                          className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditKey((v) => !v)}
                          className={`neu-btn-sm flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-neu-secondary hover:text-neu-primary ${
                            showEditKey ? 'neu-pressed text-neu-accent' : ''
                          }`}
                          title={showEditKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                        >
                          {showEditKey ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowEditAdvanced((v) => !v)}
                      className="flex cursor-pointer items-center gap-1 font-mono text-[10px] text-neu-secondary hover:text-neu-primary"
                    >
                      {showEditAdvanced ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <span>Pengaturan Lanjutan (Model / URL / Env Var)</span>
                    </button>

                    {showEditAdvanced && (
                      <div className="space-y-2.5 pt-1">
                        <div>
                          <label className="mb-1 block font-mono text-[10px] uppercase text-neu-secondary">
                            Nama Model
                          </label>
                          <input
                            value={editModelName}
                            onChange={(e) => setEditModelName(e.target.value)}
                            className="neu-input w-full rounded-xl px-3 py-1.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-mono text-[10px] uppercase text-neu-secondary">
                            Base URL
                          </label>
                          <input
                            value={editBaseUrl}
                            onChange={(e) => setEditBaseUrl(e.target.value)}
                            className="neu-input w-full rounded-xl px-3 py-1.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-mono text-[10px] uppercase text-neu-secondary">
                            Env Var Cadangan (Opsional)
                          </label>
                          <input
                            value={editEnvVar}
                            onChange={(e) => setEditEnvVar(e.target.value)}
                            placeholder="Opsional"
                            className="neu-input w-full rounded-xl px-3 py-1.5 font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="neu-btn-sm rounded-xl px-3 py-1.5 font-mono text-[11px] text-neu-secondary hover:text-neu-primary"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={updating || (!editApiKey.trim() && !showEditAdvanced)}
                        title={
                          !editApiKey.trim() && !showEditAdvanced
                            ? 'Tempel API Key baru terlebih dahulu'
                            : 'Simpan API Key baru'
                        }
                        className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 font-mono text-[11px] font-semibold text-neu-emerald"
                      >
                        {updating ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Save className="h-3 w-3" />
                        )}
                        {updating ? 'Menyimpan...' : 'Simpan Key'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Diagnostic Console (/test-llm) */}
        <div className="neu-raised rounded-2xl p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-neu-accent" />
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neu-primary">
              Tes Koneksi AI
            </h3>
          </div>

          <form onSubmit={handleRunTest} className="space-y-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Pilih Provider
                </label>
                <select
                  value={testProviderId || providers[0]?.id || ''}
                  onChange={(e) => setTestProviderId(e.target.value)}
                  disabled={providers.length === 0}
                  title={providers.length === 0 ? 'Tambahkan provider AI terlebih dahulu' : undefined}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                >
                  {providers.length === 0 ? (
                    <option value="">Belum ada provider</option>
                  ) : (
                    providers.map((p) => (
                      <option key={p.id} value={p.id} className="bg-neu">
                        {p.name} ({p.model_name})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Instruksi Sistem (System Prompt)
                </label>
                <input
                  value={testSystem}
                  onChange={(e) => setTestSystem(e.target.value)}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                />
              </div>
            </div>
            <div className="flex gap-2.5">
              <input
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
                placeholder="Tulis pesan uji coba..."
                className="neu-input flex-1 rounded-xl px-3.5 py-2.5 text-xs"
              />
              <button
                type="submit"
                disabled={testing || providers.length === 0}
                title={
                  providers.length === 0
                    ? 'Tambahkan provider AI terlebih dahulu'
                    : 'Uji koneksi ke provider AI'
                }
                className="neu-btn-sm flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-accent"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5" />
                )}
                {testing ? 'Menguji...' : 'Tes Koneksi AI'}
              </button>
            </div>
          </form>

          {testError && (
            <div className="neu-inset mt-4 flex items-center gap-2 rounded-xl px-3.5 py-2.5 font-mono text-xs text-neu-rose">
              <span className="led-rose h-1.5 w-1.5 shrink-0 rounded-full" />
              <span>{testError}</span>
            </div>
          )}

          {testResult && (
            <div className="neu-inset mt-4 space-y-2.5 rounded-xl p-4">
              <div className="flex flex-wrap gap-4 font-mono text-[11px] text-neu-secondary">
                <span>
                  Respon <strong className="text-neu-accent">{testResult.latency_ms}ms</strong>
                </span>
                <span>
                  Token{' '}
                  <strong className="text-neu-primary">
                    {testResult.input_tokens} masuk / {testResult.output_tokens} keluar
                  </strong>
                </span>
                <span>
                  Perkiraan Biaya{' '}
                  <strong className="text-neu-emerald">
                    {formatUsd(testResult.estimated_cost_usd, 5)}
                  </strong>
                </span>
              </div>
              <p className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-neu-primary">
                {testResult.content}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
