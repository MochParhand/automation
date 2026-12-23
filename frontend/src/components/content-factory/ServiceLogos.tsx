import { AlertTriangle, FlaskConical, ShieldCheck } from 'lucide-react';
import type { ContentFactorySourceStatus, ContentPlatform, IntegrationProviderId } from '../../types/contentFactory';

export function ServiceLogo({ id, className = 'h-5 w-5' }: { id: IntegrationProviderId | ContentPlatform; className?: string }) {
  switch (id) {
    case 'google_gemini':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <path d="M12 2C12.8 7.2 16.8 11.2 22 12C16.8 12.8 12.8 16.8 12 22C11.2 16.8 7.2 12.8 2 12C7.2 11.2 11.2 7.2 12 2Z" fill="#2563EB" />
          <path d="M18.5 3.5C18.8 5.1 19.9 6.2 21.5 6.5C19.9 6.8 18.8 7.9 18.5 9.5C18.2 7.9 17.1 6.8 15.5 6.5C17.1 6.2 18.2 5.1 18.5 3.5Z" fill="#0EA5E9" />
        </svg>
      );
    case 'google_tts':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="3" y="9" width="3" height="6" rx="1.5" fill="#4285F4" />
          <rect x="8" y="5" width="3" height="14" rx="1.5" fill="#34A853" />
          <rect x="13" y="7" width="3" height="10" rx="1.5" fill="#FBBC05" />
          <rect x="18" y="10" width="3" height="4" rx="1.5" fill="#EA4335" />
        </svg>
      );
    case 'elevenlabs':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="6.5" y="4" width="3.5" height="16" rx="1.2" fill="currentColor" />
          <rect x="14" y="4" width="3.5" height="16" rx="1.2" fill="currentColor" />
        </svg>
      );
    case 'pexels':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#05A081" />
          <path d="M9 17V7H13.3C15.5 7 17 8.4 17 10.4C17 12.4 15.5 13.8 13.3 13.8H11.5V17H9ZM11.5 11.7H13.1C14.1 11.7 14.6 11.2 14.6 10.4C14.6 9.6 14.1 9.1 13.1 9.1H11.5V11.7Z" fill="#FFFFFF" />
        </svg>
      );
    case 'pixabay':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#00AB6B" />
          <circle cx="9.2" cy="9.2" r="2.2" fill="#FFFFFF" />
          <path d="M5.5 17.5L10.3 12.6L13.2 15.4L15.6 13L18.5 17.5H5.5Z" fill="#FFFFFF" />
        </svg>
      );
    case 'google_drive':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <path d="M8.5 4H15.5L21 13.5L17.5 19.5H10.5L16 10L8.5 4Z" fill="#FBBC05" />
          <path d="M8.5 4L3 13.5L6.5 19.5L12 10L8.5 4Z" fill="#34A853" />
          <path d="M6.5 19.5H17.5L21 13.5H10L6.5 19.5Z" fill="#4285F4" />
        </svg>
      );
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2" y="5" width="20" height="14" rx="4" fill="#DC2626" />
          <path d="M10 9L15.5 12L10 15V9Z" fill="#FFFFFF" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#111827" />
          <path d="M14.3 6.5C15 7.7 16.1 8.4 17.5 8.5V10.7C16.3 10.6 15.2 10.2 14.3 9.5V14.2C14.3 16.4 12.6 18 10.4 18C8.3 18 6.6 16.3 6.6 14.2C6.6 12.1 8.3 10.4 10.4 10.4C10.7 10.4 11 10.4 11.3 10.5V12.7C11 12.6 10.7 12.5 10.4 12.5C9.5 12.5 8.8 13.2 8.8 14.2C8.8 15.1 9.5 15.8 10.4 15.8C11.4 15.8 12.1 15.1 12.1 14V6.5H14.3Z" fill="#22D3EE" />
          <path d="M13.8 6.5C14.5 7.7 15.6 8.4 17 8.5V10.7C15.8 10.6 14.7 10.2 13.8 9.5V14.2C13.8 16.4 12.1 18 9.9 18C9.2 18 8.5 17.8 8 17.4C8.5 17.7 9.2 17.9 9.8 17.9C11.9 17.9 13.5 16.3 13.5 14.1V6.5H13.8Z" fill="#FB7185" />
        </svg>
      );
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#E1306C" />
          <rect x="6.5" y="6.5" width="11" height="11" rx="3.2" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="2.7" stroke="#FFFFFF" strokeWidth="1.7" />
          <circle cx="15.8" cy="8.2" r="0.9" fill="#FFFFFF" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#1877F2" />
          <path d="M13.4 20V12.8H15.8L16.2 10H13.4V8.3C13.4 7.5 13.7 7 14.8 7H16.3V4.5C15.9 4.4 14.9 4.3 13.8 4.3C11.5 4.3 10.1 5.7 10.1 8.1V10H7.8V12.8H10.1V20H13.4Z" fill="#FFFFFF" />
        </svg>
      );
  }
}

export function platformLabel(platform: ContentPlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
    case 'facebook':
      return 'Facebook';
  }
}

export function DataModeBanner({
  source,
  onSwitchToDemo,
  onSwitchToLive,
}: {
  source: ContentFactorySourceStatus;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}) {
  if (source.mode === 'demo') {
    return (
      <div
        role="status"
        className="neu-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
      >
        <div className="flex items-start gap-2.5">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-neu-amber" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge-warn rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider">
                DATA DEMO / SIMULASI
              </span>
              <span className="font-semibold text-neu-primary">
                Bukan Koneksi Live
              </span>
            </div>
            <p className="mt-1 text-neu-secondary">
              {source.notice ??
                'Seluruh status koneksi, produksi, dan jadwal bersifat simulasi lokal. Tidak ada credential nyata yang dikirim ke layanan eksternal.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onSwitchToLive}
          className="neu-btn-sm shrink-0 rounded-lg px-3 py-1.5 font-mono text-[11px] font-medium text-neu-primary"
        >
          Beralih ke Mode Live
        </button>
      </div>
    );
  }

  if (source.live_backend_available) {
    return (
      <div
        role="status"
        className="neu-raised flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs"
      >
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 shrink-0 text-neu-emerald" />
          <span className="badge-ok rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider">
            KONEKSI LIVE
          </span>
          <span className="text-neu-secondary">
            Terhubung ke backend aplikasi yang sah. Credential hanya disimpan terenkripsi di server.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="neu-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-neu-amber" />
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="neu-static rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-neu-primary">
              MODE LIVE · BACKEND BELUM TERSEDIA
            </span>
          </div>
          <p className="mt-1 text-neu-secondary">
            {source.notice ??
              'Endpoint backend AI Content Factory belum aktif pada server ini. Seluruh akun ditampilkan jujur sebagai Belum Terhubung.'}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onSwitchToDemo}
        className="neu-btn-sm shrink-0 rounded-lg px-3 py-1.5 font-mono text-[11px] font-semibold text-neu-amber"
      >
        Coba Mode Demo
      </button>
    </div>
  );
}
