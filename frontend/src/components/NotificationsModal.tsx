import { useEffect, useRef, useState } from 'react';
import { Bell, Eye, EyeOff, KeyRound, Loader2, Save, X } from 'lucide-react';
import type { NotificationSettings, UpdateSettingsPayload } from '../types/api';
import { errorMessage } from '../lib/api';

interface NotificationsModalProps {
  open: boolean;
  loading: boolean;
  settings: NotificationSettings | null;
  loadError: string | null;
  onRetry: () => void;
  onClose: () => void;
  onSave: (payload: UpdateSettingsPayload) => Promise<void>;
}

export function NotificationsModal({
  open,
  loading,
  settings,
  loadError,
  onRetry,
  onClose,
  onSave,
}: NotificationsModalProps) {
  const [botToken, setBotToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [chatId, setChatId] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [removeToken, setRemoveToken] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const submitting = useRef(false);
  const masked = settings?.telegram_bot_token_masked ?? settings?.telegram_bot_token;
  const savedWebhook = settings?.notification_webhook_url ?? settings?.notify_webhook_url ?? '';

  useEffect(() => {
    if (open) {
      setBotToken('');
      setShowToken(false);
      setRemoveToken(false);
      setSaveError(null);
      setChatId(settings?.telegram_chat_id ?? '');
      setWebhookUrl(savedWebhook);
    }
  }, [open, settings, savedWebhook]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current || loading || loadError || !settings) return;
    const token = botToken.trim();
    if (!removeToken && token.startsWith('••••')) {
      setSaveError('Masukkan token baru atau kosongkan kolom untuk mempertahankan token lama.');
      return;
    }
    const payload: UpdateSettingsPayload = {};
    if (chatId.trim() !== (settings.telegram_chat_id ?? '')) payload.telegram_chat_id = chatId.trim() || null;
    if (webhookUrl.trim() !== savedWebhook) payload.notification_webhook_url = webhookUrl.trim() || null;
    if (removeToken) payload.telegram_bot_token = null;
    else if (token) payload.telegram_bot_token = token;
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }
    submitting.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(payload);
      onClose();
    } catch (failure) {
      setSaveError(errorMessage(failure, 'Gagal menyimpan pengaturan'));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={() => { if (!submitting.current) onClose(); }}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-modal-title"
        className="neu-raised relative z-10 max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-2xl p-5"
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="neu-raised-sm flex h-9 w-9 items-center justify-center rounded-xl text-neu-accent">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h2 id="notif-modal-title" className="text-sm font-semibold text-neu-primary">
                Pengaturan Notifikasi HP
              </h2>
              <p className="text-[11px] text-neu-secondary">
                Terima peringatan di HP saat tugas butuh persetujuan
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary"
            aria-label="Tutup pengaturan notifikasi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="neu-inset flex items-center justify-center gap-2 rounded-xl py-10 font-mono text-xs text-neu-secondary">
            <Loader2 className="h-4 w-4 animate-spin text-neu-accent" />
            <span>Memuat pengaturan...</span>
          </div>
        ) : loadError ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-neu-rose">{loadError}</p>
            <button type="button" className="neu-btn-sm rounded-xl px-3 py-2 text-xs" onClick={onRetry}>
              Coba muat lagi
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Telegram Bot Token */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="notification-token" className="font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Telegram Bot Token
                </label>
                {masked && (
                  <span className="neu-static inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] text-neu-emerald">
                    <KeyRound className="h-2.5 w-2.5" />
                    {masked}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="notification-token"
                  type={showToken ? 'text' : 'password'}
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder={
                    masked
                      ? 'Kosongkan jika tidak ingin mengganti token'
                      : 'mis. 123456:ABC-DEF...'
                  }
                  autoComplete="new-password"
                  disabled={saving || removeToken}
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={saving || removeToken}
                  onClick={() => setShowToken((v) => !v)}
                  className={`neu-btn-sm flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-neu-secondary hover:text-neu-primary ${
                    showToken ? 'neu-pressed text-neu-accent' : ''
                  }`}
                  title={showToken ? 'Sembunyikan token' : 'Tampilkan token'}
                  aria-label={showToken ? 'Sembunyikan token' : 'Tampilkan token'}
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {(settings?.has_telegram_bot_token || masked) && (
                <label className="mt-2 flex items-center gap-2 text-xs text-neu-secondary">
                  <input type="checkbox" checked={removeToken} disabled={saving}
                    onChange={(event) => setRemoveToken(event.target.checked)} />
                  Hapus token tersimpan
                </label>
              )}
            </div>

            {/* Telegram Chat ID */}
            <div>
              <label htmlFor="notification-chat-id" className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Telegram Chat ID
              </label>
              <input
                id="notification-chat-id"
                disabled={saving}
                type="text"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="mis. 123456789 atau -1001234567890"
                className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
              />
            </div>

            {/* Webhook URL Alternatif */}
            <div>
              <label htmlFor="notification-webhook" className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Webhook URL Alternatif (Discord / n8n / Make)
              </label>
              <input
                id="notification-webhook"
                disabled={saving}
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/... atau URL n8n / Make"
                className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
              />
            </div>
            {saveError && <p role="alert" className="break-words text-xs text-neu-rose">{saveError}</p>}

            {/* Footer Actions */}
            <div className="flex justify-end gap-2.5 border-t neu-divider pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="neu-btn-sm rounded-xl px-4 py-2 font-mono text-xs text-neu-secondary hover:text-neu-primary"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-neu-emerald"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
