import { useEffect, useState } from 'react';
import { Bell, Eye, EyeOff, KeyRound, Loader2, Save, X } from 'lucide-react';
import type { NotificationSettings, UpdateSettingsPayload } from '../types/api';

interface NotificationsModalProps {
  open: boolean;
  loading: boolean;
  settings: NotificationSettings | null;
  onClose: () => void;
  onSave: (payload: UpdateSettingsPayload) => Promise<void>;
}

export function NotificationsModal({
  open,
  loading,
  settings,
  onClose,
  onSave,
}: NotificationsModalProps) {
  const [botToken, setBotToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [chatId, setChatId] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setBotToken('');
      setShowToken(false);
      setChatId(settings?.telegram_chat_id ?? '');
      setWebhookUrl(settings?.notification_webhook_url ?? '');
    }
  }, [open, settings]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: UpdateSettingsPayload = {
        telegram_chat_id: chatId.trim() || null,
        notification_webhook_url: webhookUrl.trim() || null,
      };
      if (botToken.trim()) {
        payload.telegram_bot_token = botToken.trim();
      }
      await onSave(payload);
      onClose();
    } catch {
      // Error toast handled in App.tsx
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-modal-title"
        className="neu-raised relative z-10 w-full max-w-md rounded-2xl p-5"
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
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Telegram Bot Token */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                  Telegram Bot Token
                </label>
                {settings?.telegram_bot_token_masked && (
                  <span className="neu-static inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] text-neu-emerald">
                    <KeyRound className="h-2.5 w-2.5" />
                    {settings.telegram_bot_token_masked}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder={
                    settings?.telegram_bot_token_masked
                      ? 'Kosongkan jika tidak ingin mengganti token'
                      : 'mis. 123456:ABC-DEF...'
                  }
                  autoComplete="new-password"
                  className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
                />
                <button
                  type="button"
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
            </div>

            {/* Telegram Chat ID */}
            <div>
              <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Telegram Chat ID
              </label>
              <input
                type="text"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="mis. 123456789 atau -1001234567890"
                className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
              />
            </div>

            {/* Webhook URL Alternatif */}
            <div>
              <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                Webhook URL Alternatif (Discord / n8n / Make)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/... atau URL n8n / Make"
                className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
              />
            </div>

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
