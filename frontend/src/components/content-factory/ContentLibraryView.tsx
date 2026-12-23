import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Film,
  HardDrive,
  Play,
  Save,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ContentApprovalStatus,
  ContentFactorySourceStatus,
  ContentLibraryItem,
  UpdateLibraryItemPayload,
} from '../../types/contentFactory';
import { formatJakartaDateTime } from '../../lib/contentFactoryApi';
import { DataModeBanner, platformLabel, ServiceLogo } from './ServiceLogos';

interface ContentLibraryViewProps {
  readOnly: boolean;
  source: ContentFactorySourceStatus;
  items: ContentLibraryItem[];
  onUpdateItem: (itemId: string, payload: UpdateLibraryItemPayload) => Promise<void>;
  onDecideItem: (itemId: string, decision: 'approve' | 'reject', note?: string) => Promise<void>;
  onOpenStudio: () => void;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}

function approvalBadge(status: ContentApprovalStatus) {
  switch (status) {
    case 'approved':
      return { label: 'Disetujui', cls: 'badge-ok', dot: 'led-emerald' };
    case 'rejected':
      return { label: 'Ditolak', cls: 'neu-static text-neu-rose', dot: 'led-rose' };
    default:
      return { label: 'Menunggu Persetujuan', cls: 'badge-warn', dot: 'led-amber' };
  }
}

export function ContentLibraryView({
  readOnly,
  source,
  items,
  onUpdateItem,
  onDecideItem,
  onOpenStudio,
  onSwitchToDemo,
  onSwitchToLive,
}: ContentLibraryViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ContentApprovalStatus>('all');
  const [query, setQuery] = useState('');
  const [previewItem, setPreviewItem] = useState<ContentLibraryItem | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editScript, setEditScript] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.approval_status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.caption.toLowerCase().includes(q) ||
        item.hashtags.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [items, statusFilter, query]);

  const startEdit = (item: ContentLibraryItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditScript(item.script);
    setEditCaption(item.caption);
    setEditHashtags(item.hashtags.join(' '));
  };

  const handleSaveEdit = async (itemId: string) => {
    if (!editTitle.trim()) return;
    setBusyId(itemId);
    try {
      const hashtags = editHashtags
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
      await onUpdateItem(itemId, {
        title: editTitle.trim(),
        script: editScript.trim(),
        caption: editCaption.trim(),
        hashtags,
      });
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleDecision = async (itemId: string, decision: 'approve' | 'reject', note?: string) => {
    setBusyId(itemId);
    try {
      await onDecideItem(itemId, decision, note);
      if (decision === 'reject') {
        setRejectingId(null);
        setRejectNote('');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadPackage = (item: ContentLibraryItem) => {
    const payload = {
      title: item.title,
      category: item.category,
      duration_seconds: item.duration_seconds,
      aspect_ratio: item.aspect_ratio,
      approval_status: item.approval_status,
      script: item.script,
      caption: item.caption,
      hashtags: item.hashtags,
      drive_url: item.drive_url,
      published_links: item.published_links,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${item.id}-paket-konten.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <DataModeBanner
          source={source}
          onSwitchToDemo={onSwitchToDemo}
          onSwitchToLive={onSwitchToLive}
        />

        {/* Filter & Search Bar */}
        <section className="neu-raised flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'all', label: `Semua (${items.length})` },
                {
                  id: 'waiting_approval',
                  label: `Menunggu (${items.filter((i) => i.approval_status === 'waiting_approval').length})`,
                },
                {
                  id: 'approved',
                  label: `Disetujui (${items.filter((i) => i.approval_status === 'approved').length})`,
                },
                {
                  id: 'rejected',
                  label: `Ditolak (${items.filter((i) => i.approval_status === 'rejected').length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`neu-btn-sm rounded-lg px-3 py-1.5 text-xs font-medium ${
                  statusFilter === tab.id ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-neu-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari judul, caption, hashtag..."
              aria-label="Cari di Content Library"
              className="neu-input w-full rounded-xl py-2 pl-8 pr-3 text-xs"
            />
          </div>
        </section>

        {filtered.length === 0 ? (
          <div className="neu-inset rounded-xl px-6 py-12 text-center">
            <p className="text-sm font-semibold text-neu-primary">Belum ada aset konten</p>
            <p className="mt-1 text-xs text-neu-secondary">
              Hasil produksi dari Content Studio akan muncul di sini untuk ditinjau, diedit, disetujui, atau ditolak.
            </p>
            <button
              type="button"
              onClick={onOpenStudio}
              className="neu-btn-sm mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-neu-accent"
            >
              Buat Konten di Studio
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {filtered.map((item) => {
              const badge = approvalBadge(item.approval_status);
              const isEditing = editingId === item.id;
              const isRejecting = rejectingId === item.id;
              const busy = busyId === item.id;

              return (
                <article
                  key={item.id}
                  data-testid={`library-card-${item.id}`}
                  className="neu-raised flex flex-col justify-between gap-4 rounded-xl p-4"
                >
                  <div className="space-y-3">
                    {/* Thumbnail + Header */}
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => setPreviewItem(item)}
                        aria-label={`Preview video ${item.title}`}
                        className="group relative flex h-32 w-full shrink-0 flex-col justify-between overflow-hidden rounded-xl p-3 text-left text-white sm:w-40"
                        style={{
                          background: `linear-gradient(135deg, ${item.thumbnail_accent}, #18181b)`,
                        }}
                      >
                        <span className="inline-flex w-fit rounded bg-black/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                          {item.thumbnail_label}
                        </span>
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20 backdrop-blur-xs transition group-hover:scale-105">
                            <Play className="h-3.5 w-3.5 fill-white" />
                          </span>
                          <span>Preview Video</span>
                        </div>
                      </button>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="neu-static rounded px-2 py-0.5 font-mono text-[10px] text-neu-secondary">
                            {item.category} · {item.aspect_ratio} · {item.duration_seconds} dtk
                          </span>
                          <span
                            className={`${badge.cls} inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                            {badge.label}
                          </span>
                        </div>

                        <h3 className="text-sm font-bold leading-snug text-neu-primary">
                          {item.title}
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.platforms.map((platform) => (
                            <span
                              key={platform}
                              className="neu-inset inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-neu-secondary"
                            >
                              <ServiceLogo id={platform} className="h-3 w-3" />
                              {platformLabel(platform)}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Edit Mode OR Content Details */}
                    {isEditing ? (
                      <div className="neu-inset space-y-3 rounded-xl p-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-neu-primary">
                            Judul
                          </label>
                          <input
                            type="text"
                            aria-label="Edit judul konten"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="neu-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-neu-primary">
                            Naskah
                          </label>
                          <textarea
                            rows={3}
                            aria-label="Edit naskah konten"
                            value={editScript}
                            onChange={(e) => setEditScript(e.target.value)}
                            className="neu-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-neu-primary">
                            Caption
                          </label>
                          <textarea
                            rows={2}
                            aria-label="Edit caption konten"
                            value={editCaption}
                            onChange={(e) => setEditCaption(e.target.value)}
                            className="neu-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-neu-primary">
                            Hashtag (pisahkan dengan spasi)
                          </label>
                          <input
                            type="text"
                            aria-label="Edit hashtag konten"
                            value={editHashtags}
                            onChange={(e) => setEditHashtags(e.target.value)}
                            className="neu-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="neu-btn-sm rounded-lg px-3 py-1.5 text-xs text-neu-secondary"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveEdit(item.id)}
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-neu-accent"
                          >
                            <Save className="h-3.5 w-3.5" />
                            Simpan Perubahan
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5 text-xs">
                        <div className="neu-inset rounded-lg p-3">
                          <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-neu-muted">
                            Naskah
                          </div>
                          <p className="leading-relaxed text-neu-secondary">{item.script}</p>
                        </div>

                        <div className="neu-inset rounded-lg p-3">
                          <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-neu-muted">
                            Caption & Hashtag
                          </div>
                          <p className="leading-relaxed text-neu-primary">{item.caption}</p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.hashtags.map((tag) => (
                              <span
                                key={tag}
                                className="neu-static rounded px-2 py-0.5 font-mono text-[10px] text-neu-accent"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Rejection Note if rejected */}
                    {item.approval_status === 'rejected' && item.rejection_note && (
                      <div className="rounded-lg border border-red-300/60 bg-red-50/70 px-3 py-2 text-xs text-neu-rose dark:border-red-900/60 dark:bg-red-950/30">
                        Catatan penolakan: {item.rejection_note}
                      </div>
                    )}

                    {/* Google Drive & Publication Links */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t neu-divider pt-2.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-neu-secondary">
                        <HardDrive className="h-3.5 w-3.5 text-neu-accent" />
                        {item.drive_url ? (
                          <a
                            href={item.drive_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-neu-accent hover:underline"
                          >
                            Link Google Drive
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span>Belum diunggah ke Google Drive</span>
                        )}
                      </span>

                      <span className="inline-flex flex-wrap items-center gap-2 text-neu-secondary">
                        <Film className="h-3.5 w-3.5 text-neu-muted" />
                        {item.published_links.length > 0 ? (
                          item.published_links.map((pub) => (
                            <a
                              key={pub.url}
                              href={pub.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-neu-emerald hover:underline"
                            >
                              Link {platformLabel(pub.platform)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ))
                        ) : (
                          <span>Belum dipublikasikan</span>
                        )}
                      </span>
                    </div>

                    {/* Reject Inline Prompt */}
                    {isRejecting && (
                      <div className="neu-inset space-y-2 rounded-xl p-3">
                        <label className="block text-xs font-medium text-neu-primary">
                          Alasan penolakan (opsional)
                        </label>
                        <input
                          type="text"
                          value={rejectNote}
                          onChange={(e) => setRejectNote(e.target.value)}
                          placeholder="Mis. Perbaiki hook pembuka dan sesuaikan caption"
                          className="neu-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(null);
                              setRejectNote('');
                            }}
                            className="neu-btn-sm rounded-lg px-3 py-1 text-xs text-neu-secondary"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDecision(item.id, 'reject', rejectNote)}
                            className="neu-btn-sm rounded-lg px-3 py-1 text-xs font-semibold text-neu-rose"
                          >
                            Konfirmasi Tolak
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Action Footer: Download, Edit, Approve, Reject */}
                  <div className="flex flex-wrap items-center gap-2 border-t neu-divider pt-3">
                    <button
                      type="button"
                      onClick={() => handleDownloadPackage(item)}
                      className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-primary"
                    >
                      <Download className="h-3.5 w-3.5 text-neu-accent" />
                      Download
                    </button>

                    <button
                      type="button"
                      disabled={readOnly || isEditing}
                      onClick={() => startEdit(item)}
                      className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-secondary"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>

                    <div className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        disabled={readOnly || busy || item.approval_status === 'approved'}
                        onClick={() => void handleDecision(item.id, 'approve')}
                        className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-neu-emerald"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Setujui
                      </button>

                      <button
                        type="button"
                        disabled={readOnly || busy}
                        onClick={() => setRejectingId(item.id)}
                        className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-neu-rose"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Tolak
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Video Preview Modal */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
        >
          <div className="neu-raised w-full max-w-lg rounded-2xl p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="video-preview-title" className="text-sm font-bold text-neu-primary">
                  {previewItem.title}
                </h3>
                <p className="mt-0.5 font-mono text-[11px] text-neu-muted">
                  {previewItem.aspect_ratio} · {previewItem.duration_seconds} dtk · Diperbarui{' '}
                  {formatJakartaDateTime(previewItem.updated_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Tutup preview video"
                className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              {previewItem.video_preview_url ? (
                <video
                  src={previewItem.video_preview_url}
                  controls
                  className="max-h-80 w-full rounded-xl bg-black"
                />
              ) : (
                <div
                  className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl p-6 text-center text-white"
                  style={{
                    background: `linear-gradient(135deg, ${previewItem.thumbnail_accent}, #111113)`,
                  }}
                >
                  <Film className="h-8 w-8 opacity-90" />
                  <p className="text-sm font-semibold">Pratinjau Video {previewItem.is_demo ? '(Mode Demo)' : ''}</p>
                  <p className="max-w-sm text-xs text-white/80">
                    Stream file MP4 akan diputar di sini setelah tahap Assembly/Editing menghasilkan artefak video di backend.
                  </p>
                </div>
              )}
            </div>

            <div className="neu-inset mt-4 rounded-xl p-3 text-xs text-neu-secondary">
              <strong className="text-neu-primary">Naskah:</strong> {previewItem.script}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
