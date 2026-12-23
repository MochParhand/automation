import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  Link2,
  Link2Off,
  Loader2,
  Lock,
  RefreshCw,
  Shield,
  Unplug,
  X,
} from 'lucide-react';
import type {
  ContentFactorySourceStatus,
  IntegrationAccount,
  IntegrationCategory,
  IntegrationProviderId,
} from '../../types/contentFactory';
import { formatJakartaDateTime } from '../../lib/contentFactoryApi';
import { DataModeBanner, ServiceLogo } from './ServiceLogos';

interface IntegrationsViewProps {
  readOnly: boolean;
  source: ContentFactorySourceStatus;
  integrations: IntegrationAccount[];
  loading: boolean;
  onRefresh: () => void;
  onStartOAuth: (providerId: IntegrationProviderId, reconnect?: boolean) => Promise<void>;
  onConnectApiKey: (
    providerId: IntegrationProviderId,
    apiKey: string,
    accountLabel: string,
    reconnect?: boolean,
  ) => Promise<void>;
  onTestConnection: (providerId: IntegrationProviderId) => Promise<void>;
  onDisconnect: (providerId: IntegrationProviderId) => Promise<void>;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}

const CATEGORY_ORDER: { key: IntegrationCategory; title: string; subtitle: string }[] = [
  {
    key: 'ai_provider',
    title: 'AI PROVIDER',
    subtitle: 'Model bahasa dan sintesis suara untuk riset, penulisan naskah, dan voice over.',
  },
  {
    key: 'media_provider',
    title: 'MEDIA PROVIDER',
    subtitle: 'Penyedia stok foto, B-roll video, dan visual berlisensi aman.',
  },
  {
    key: 'cloud_storage',
    title: 'CLOUD STORAGE',
    subtitle: 'Penyimpanan arsip video, naskah, dan aset produksi terpusat.',
  },
  {
    key: 'social_media',
    title: 'SOCIAL MEDIA',
    subtitle: 'Akun tujuan distribusi dan penjadwalan konten dengan persetujuan pengguna.',
  },
];

function statusPresentation(item: IntegrationAccount) {
  switch (item.status) {
    case 'connected':
      return {
        label: item.is_demo ? 'Terhubung (Demo)' : 'Terhubung',
        badgeClass: item.is_demo ? 'badge-warn' : 'badge-ok',
        dotClass: item.is_demo ? 'led-amber' : 'led-emerald',
      };
    case 'expired':
      return {
        label: 'Token Kedaluwarsa',
        badgeClass: 'badge-warn',
        dotClass: 'led-amber',
      };
    case 'error':
      return {
        label: 'Gangguan Koneksi',
        badgeClass: 'neu-static text-neu-rose',
        dotClass: 'led-rose',
      };
    case 'connecting':
      return {
        label: 'Menghubungkan...',
        badgeClass: 'neu-static text-neu-accent',
        dotClass: 'led-cyan animate-pulse',
      };
    default:
      return {
        label: 'Belum Terhubung',
        badgeClass: 'neu-static text-neu-secondary',
        dotClass: 'led-off',
      };
  }
}

export function IntegrationsView({
  readOnly,
  source,
  integrations,
  loading,
  onRefresh,
  onStartOAuth,
  onConnectApiKey,
  onTestConnection,
  onDisconnect,
  onSwitchToDemo,
  onSwitchToLive,
}: IntegrationsViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | IntegrationCategory>('all');
  const [expandedGuide, setExpandedGuide] = useState<Record<string, boolean>>({});
  const [busyById, setBusyById] = useState<Record<string, string | null>>({});

  // Ephemeral modal state: API key lives ONLY in memory while dialog is open and is cleared on submit/close.
  const [activeModal, setActiveModal] = useState<{
    provider: IntegrationAccount;
    reconnect: boolean;
  } | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [accountLabelDraft, setAccountLabelDraft] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submittingModal, setSubmittingModal] = useState(false);

  const connectedCount = useMemo(
    () => integrations.filter((item) => item.status === 'connected').length,
    [integrations],
  );
  const attentionCount = useMemo(
    () => integrations.filter((item) => item.status === 'expired' || item.status === 'error').length,
    [integrations],
  );

  const visibleCategories = useMemo(
    () =>
      categoryFilter === 'all'
        ? CATEGORY_ORDER
        : CATEGORY_ORDER.filter((cat) => cat.key === categoryFilter),
    [categoryFilter],
  );

  const closeModal = () => {
    setActiveModal(null);
    setApiKeyDraft('');
    setAccountLabelDraft('');
    setModalError(null);
    setSubmittingModal(false);
  };

  const openConnectFlow = (provider: IntegrationAccount, reconnect: boolean) => {
    setApiKeyDraft('');
    setAccountLabelDraft(provider.account_name ?? '');
    setModalError(null);
    setActiveModal({ provider, reconnect });
  };

  const runAction = async (providerId: IntegrationProviderId, label: string, fn: () => Promise<void>) => {
    setBusyById((prev) => ({ ...prev, [providerId]: label }));
    try {
      await fn();
    } finally {
      setBusyById((prev) => ({ ...prev, [providerId]: null }));
    }
  };

  const handleConfirmModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeModal || submittingModal) return;
    setSubmittingModal(true);
    setModalError(null);
    const { provider, reconnect } = activeModal;
    try {
      if (provider.auth_method === 'oauth') {
        await runAction(provider.id, reconnect ? 'reconnect' : 'connect', () =>
          onStartOAuth(provider.id, reconnect),
        );
      } else {
        const keyToSend = apiKeyDraft.trim();
        if (keyToSend.length < 8) {
          setModalError('Masukkan API Key yang valid (minimal 8 karakter).');
          setSubmittingModal(false);
          return;
        }
        await runAction(provider.id, reconnect ? 'reconnect' : 'connect', () =>
          onConnectApiKey(provider.id, keyToSend, accountLabelDraft.trim(), reconnect),
        );
      }
      closeModal();
    } catch (err) {
      setModalError(
        err instanceof Error
          ? err.message
          : 'Gagal menghubungkan layanan. Periksa kembali konfigurasi server.',
      );
      setSubmittingModal(false);
    } finally {
      // Always wipe sensitive API key from memory after submission attempt
      setApiKeyDraft('');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Source Distinction Banner (Live vs Demo) */}
        <DataModeBanner
          source={source}
          onSwitchToDemo={onSwitchToDemo}
          onSwitchToLive={onSwitchToLive}
        />

        {/* Header & Security Notice */}
        <section className="neu-raised flex flex-col gap-4 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-neu-primary">Integrasi Akun & Credential</h2>
              <span className="neu-static rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold text-neu-primary">
                {connectedCount} / {integrations.length}{' '}
                {source.mode === 'demo' ? 'Terhubung (Demo)' : 'Terhubung'}
              </span>
              {attentionCount > 0 && (
                <span className="badge-warn rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold">
                  {attentionCount} Perlu Tindakan
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-neu-secondary">
              Siapkan provider AI, media stok, Google Drive, dan akun media sosial sebelum menjalankan produksi.
              API Key tidak pernah disimpan di localStorage browser, dan token/client secret tidak pernah ditampilkan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="neu-btn-sm flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-xs font-medium text-neu-primary"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Segarkan Status
            </button>
          </div>
        </section>

        {/* Security Guarantee Strip */}
        <div className="neu-inset flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl px-4 py-2.5 text-[11px] text-neu-secondary">
          <span className="flex items-center gap-1.5 font-medium text-neu-primary">
            <Lock className="h-3.5 w-3.5 text-neu-accent" />
            Keamanan Credential:
          </span>
          <span>OAuth 2.0 untuk Google TTS, Google Drive, YouTube, TikTok, Instagram, Facebook</span>
          <span>•</span>
          <span>API Key dikirim hanya ke backend aplikasi yang sah</span>
          <span>•</span>
          <span>Nol penyimpanan secret di localStorage</span>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter kategori integrasi">
          <button
            type="button"
            role="tab"
            aria-selected={categoryFilter === 'all'}
            onClick={() => setCategoryFilter('all')}
            className={`neu-btn-sm rounded-lg px-3 py-1.5 text-xs font-medium ${
              categoryFilter === 'all' ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
            }`}
          >
            Semua ({integrations.length})
          </button>
          {CATEGORY_ORDER.map((cat) => {
            const count = integrations.filter((i) => i.category === cat.key).length;
            const active = categoryFilter === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategoryFilter(cat.key)}
                className={`neu-btn-sm rounded-lg px-3 py-1.5 text-xs font-medium ${
                  active ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                }`}
              >
                {cat.title} ({count})
              </button>
            );
          })}
        </div>

        {/* Grouped Service Cards */}
        <div className="space-y-7">
          {visibleCategories.map((group) => {
            const items = integrations.filter((i) => i.category === group.key);
            return (
              <section key={group.key} aria-labelledby={`cat-${group.key}`} className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b neu-divider pb-2">
                  <div>
                    <h3
                      id={`cat-${group.key}`}
                      className="font-mono text-xs font-bold uppercase tracking-widest text-neu-primary"
                    >
                      {group.title}
                    </h3>
                    <p className="mt-0.5 text-xs text-neu-muted">{group.subtitle}</p>
                  </div>
                  <span className="font-mono text-[11px] text-neu-muted">
                    {items.filter((i) => i.status === 'connected').length}/{items.length} aktif
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {items.map((item) => {
                    const statusUi = statusPresentation(item);
                    const busy = busyById[item.id];
                    const guideOpen = Boolean(expandedGuide[item.id]);
                    const isConnected = item.status === 'connected';
                    const hasExistingAccount =
                      item.status === 'connected' ||
                      item.status === 'expired' ||
                      item.status === 'error';

                    return (
                      <article
                        key={item.id}
                        data-testid={`integration-card-${item.id}`}
                        className="neu-raised flex flex-col justify-between gap-4 rounded-xl p-4"
                      >
                        <div className="space-y-3">
                          {/* Card Top: Logo + Name + Connection Status */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="neu-inset flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                                <ServiceLogo id={item.id} className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="truncate text-sm font-bold text-neu-primary">
                                    {item.name}
                                  </h4>
                                  <span className="neu-static rounded px-1.5 py-0.5 font-mono text-[10px] text-neu-secondary">
                                    {item.auth_method === 'oauth' ? 'OAuth 2.0' : 'API Key'}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-xs text-neu-secondary">
                                  Akun:{' '}
                                  <span className="font-medium text-neu-primary">
                                    {item.account_name ?? 'Belum ada akun terhubung'}
                                  </span>
                                </p>
                              </div>
                            </div>

                            <span
                              className={`${statusUi.badgeClass} inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${statusUi.dotClass}`} />
                              {statusUi.label}
                            </span>
                          </div>

                          {/* Token Status Metadata (never exposes secret/raw token) */}
                          <div className="neu-inset space-y-1.5 rounded-lg p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] uppercase tracking-wider text-neu-muted">
                                Status Token
                              </span>
                              {item.last_latency_ms !== null && (
                                <span className="font-mono text-[10px] text-neu-emerald">
                                  Latensi {item.last_latency_ms} ms
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-neu-primary">
                              {item.token_status ??
                                (item.auth_method === 'oauth'
                                  ? 'Belum ada sesi OAuth aktif di server.'
                                  : 'Belum ada API Key tersimpan di server.')}
                            </p>
                            {item.token_expires_at && (
                              <p className="font-mono text-[11px] text-neu-secondary">
                                Masa berlaku: {formatJakartaDateTime(item.token_expires_at)}
                              </p>
                            )}
                          </div>

                          {/* Friendly Error Message */}
                          {item.error_message && (
                            <div
                              role="alert"
                              className="flex items-start gap-2 rounded-lg border border-red-300/60 bg-red-50/70 px-3 py-2 text-xs text-neu-rose dark:border-red-900/60 dark:bg-red-950/30"
                            >
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                              <span>{item.error_message}</span>
                            </div>
                          )}

                          {/* Required Permissions */}
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-neu-secondary">
                              <Shield className="h-3.5 w-3.5 text-neu-accent" />
                              Izin yang diperlukan
                            </div>
                            <ul className="list-disc space-y-0.5 pl-5 text-[11px] leading-relaxed text-neu-secondary">
                              {item.required_permissions.map((perm) => (
                                <li key={perm}>{perm}</li>
                              ))}
                            </ul>
                          </div>

                          {/* API Guide Toggle & Official Documentation Link */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t neu-divider pt-2.5 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedGuide((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                              }
                              aria-expanded={guideOpen}
                              className="inline-flex items-center gap-1.5 font-medium text-neu-accent hover:underline"
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                              Petunjuk mendapatkan API
                              {guideOpen ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>

                            <a
                              href={item.docs_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-neu-secondary hover:text-neu-primary hover:underline"
                            >
                              Dokumentasi resmi
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>

                          {guideOpen && (
                            <ol className="neu-inset list-decimal space-y-1.5 rounded-lg py-2.5 pl-7 pr-3 text-xs leading-relaxed text-neu-secondary">
                              {item.api_guide_steps.map((step, index) => (
                                <li key={index}>{step}</li>
                              ))}
                            </ol>
                          )}
                        </div>

                        {/* Action Buttons: Hubungkan, Uji Koneksi, Hubungkan Ulang, Putuskan */}
                        <div className="flex flex-wrap items-center gap-2 border-t neu-divider pt-3">
                          <button
                            type="button"
                            disabled={readOnly || Boolean(busy) || isConnected}
                            onClick={() => openConnectFlow(item, false)}
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-neu-primary"
                          >
                            {busy === 'connect' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : item.auth_method === 'oauth' ? (
                              <Link2 className="h-3.5 w-3.5 text-neu-accent" />
                            ) : (
                              <KeyRound className="h-3.5 w-3.5 text-neu-accent" />
                            )}
                            Hubungkan
                          </button>

                          <button
                            type="button"
                            disabled={readOnly || Boolean(busy)}
                            onClick={() =>
                              void runAction(item.id, 'test', () => onTestConnection(item.id))
                            }
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-emerald"
                          >
                            {busy === 'test' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            Uji Koneksi
                          </button>

                          <button
                            type="button"
                            disabled={readOnly || Boolean(busy) || !hasExistingAccount}
                            onClick={() => openConnectFlow(item, true)}
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-amber"
                          >
                            {busy === 'reconnect' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            Hubungkan Ulang
                          </button>

                          <button
                            type="button"
                            disabled={readOnly || Boolean(busy) || !hasExistingAccount}
                            onClick={() =>
                              void runAction(item.id, 'disconnect', () => onDisconnect(item.id))
                            }
                            className="neu-btn-sm ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-rose"
                          >
                            {busy === 'disconnect' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : item.status === 'disconnected' ? (
                              <Link2Off className="h-3.5 w-3.5" />
                            ) : (
                              <Unplug className="h-3.5 w-3.5" />
                            )}
                            Putuskan
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* Secure Connect / Reconnect Modal */}
      {activeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="connect-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
        >
          <div className="neu-raised w-full max-w-md rounded-2xl p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="neu-inset flex h-10 w-10 items-center justify-center rounded-xl">
                  <ServiceLogo id={activeModal.provider.id} className="h-5 w-5" />
                </div>
                <div>
                  <h3 id="connect-modal-title" className="text-sm font-bold text-neu-primary">
                    {activeModal.reconnect ? 'Hubungkan Ulang' : 'Hubungkan'}{' '}
                    {activeModal.provider.name}
                  </h3>
                  <p className="text-xs text-neu-secondary">
                    {activeModal.provider.auth_method === 'oauth'
                      ? 'Otorisasi aman melalui OAuth 2.0 backend'
                      : 'API Key dikirim langsung ke backend aplikasi yang sah'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Tutup dialog koneksi"
                className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmModal} className="mt-4 space-y-4">
              {source.mode === 'demo' && (
                <div className="badge-warn rounded-lg px-3 py-2 text-xs">
                  <strong>Mode Demo Aktif:</strong> Tindakan ini hanya menjalankan simulasi lokal
                  dan tidak menghubungkan akun nyata.
                </div>
              )}

              {activeModal.provider.auth_method === 'oauth' ? (
                <div className="neu-inset space-y-2 rounded-xl p-3.5 text-xs text-neu-secondary">
                  <p className="font-semibold text-neu-primary">
                    Izin OAuth yang akan diminta:
                  </p>
                  <ul className="list-disc space-y-1 pl-4">
                    {activeModal.provider.required_permissions.map((perm) => (
                      <li key={perm}>{perm}</li>
                    ))}
                  </ul>
                  <p className="pt-1 text-[11px] text-neu-muted">
                    Client Secret dan Refresh Token dikelola sepenuhnya oleh server backend dan tidak
                    pernah dikirim ke browser.
                  </p>
                </div>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="cf-account-label"
                      className="mb-1 block text-xs font-medium text-neu-primary"
                    >
                      Label Akun (opsional)
                    </label>
                    <input
                      id="cf-account-label"
                      type="text"
                      value={accountLabelDraft}
                      onChange={(e) => setAccountLabelDraft(e.target.value)}
                      placeholder={`Mis. ${activeModal.provider.name} Tim Produksi`}
                      className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cf-api-key-input"
                      className="mb-1 block text-xs font-medium text-neu-primary"
                    >
                      API Key {activeModal.provider.name}
                    </label>
                    <input
                      id="cf-api-key-input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      required
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder="Tempel API Key dari penyedia resmi"
                      className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                    />
                    <p className="mt-1.5 text-[11px] text-neu-muted">
                      Kunci tidak disimpan di localStorage dan langsung dihapus dari memori browser
                      setelah dikirim ke backend.
                    </p>
                  </div>
                </>
              )}

              {modalError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300/60 bg-red-50/80 px-3 py-2 text-xs text-neu-rose dark:border-red-900/60 dark:bg-red-950/30"
                >
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeModal}
                  className="neu-btn-sm rounded-lg px-3.5 py-2 text-xs font-medium text-neu-secondary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingModal}
                  className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-neu-accent"
                >
                  {submittingModal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {activeModal.provider.auth_method === 'oauth'
                    ? source.mode === 'demo'
                      ? 'Simulasikan OAuth'
                      : 'Lanjutkan OAuth'
                    : 'Simpan ke Backend'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
