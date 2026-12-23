import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Command,
  Copy,
  Download,
  Eye,
  FileCode2,
  Film,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Terminal,
  X,
} from 'lucide-react';
import type {
  Agent,
  Message,
  Division,
  SendCommandPayload,
  TaskActionPayload,
  TaskActionType,
  TaskArtifact,
} from '../types/api';
import { api, ApiError, errorMessage } from '../lib/api';
import { extractOutputDisplay, formatBytes, formatTime, getStatusMeta } from '../lib/format';
import { getPendingAction } from '../lib/tasks';
import { useCommandDraft } from '../lib/useCommandDraft';

interface GroupChatViewProps {
  division: Division | null;
  draftKey: string;
  role: string;
  agents: Agent[];
  messages: Message[];
  artifactsByTask: Record<string, TaskArtifact[]>;
  loading: boolean;
  feedError: string | null;
  onRefresh: () => void;
  onConflict: () => Promise<boolean>;
  onSendCommand: (payload: SendCommandPayload, idempotencyKey: string) => Promise<void>;
  onTaskAction: (taskId: string, payload: TaskActionPayload) => Promise<void>;
  onNavigateToAgents: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const isVideoArtifact = (a: TaskArtifact) =>
  a.mime_type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(a.name);

const isImageArtifact = (a: TaskArtifact) =>
  a.mime_type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(a.name);

const isCodeOrTextArtifact = (a: TaskArtifact) =>
  a.mime_type.startsWith('text/') ||
  a.mime_type.includes('json') ||
  a.mime_type.includes('xml') ||
  a.mime_type.includes('javascript') ||
  /\.(ts|tsx|js|jsx|json|yml|yaml|sql|py|rs|go|php|html|css|md|txt|sh|env|toml|dockerfile)$/i.test(
    a.name,
  );

function decisionVersion(message: Message) {
  return getPendingAction(message.output_result)?.proposal_id ?? JSON.stringify([
    message.output_result, message.logs.length, message.logs.at(-1)?.created_at,
  ]);
}

function ArtifactMedia({ artifact, video }: { artifact: TaskArtifact; video: boolean }) {
  const [blobUrl, setBlobUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const downloadUrl = artifact.download_url;
  useEffect(() => {
    if (!downloadUrl.startsWith('/')) return;
    const controller = new AbortController();
    let url: string | undefined;
    void api.fetchArtifactBlob(downloadUrl, controller.signal).then((blob) => {
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [downloadUrl]);
  const url = downloadUrl.startsWith('/') ? blobUrl : api.resolveArtifactUrl(downloadUrl);
  if (!url) return <p className="px-1 text-xs text-neu-secondary">
    {failed ? 'Pratinjau gagal dimuat. File tetap dapat diunduh.' : 'Memuat pratinjau…'}
  </p>;
  return video
    ? <video controls playsInline preload="metadata" src={url} className="max-h-72 w-full rounded-lg bg-black/80" />
    : <img src={url} alt={artifact.name} loading="lazy" className="max-h-64 w-full rounded-lg object-contain" />;
}

export function GroupChatView({ role,
  division,
  draftKey,
  agents,
  messages,
  artifactsByTask,
  loading,
  feedError,
  onRefresh,
  onConflict,
  onSendCommand,
  onTaskAction,
  onNavigateToAgents,
  onNotify,
}: GroupChatViewProps) {
  const { draft, sending, error: commandError, update: updateDraft, submit } = useCommandDraft(draftKey, onSendCommand);
  const { instruction, showPayload, payloadText } = draft;
  const activeAgents = agents.filter((agent) => agent.is_active);
  const selectedAgentId = activeAgents.some((agent) => agent.id === draft.agentId)
    ? draft.agentId
    : activeAgents[0]?.id ?? '';

  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [revisingTaskId, setRevisingTaskId] = useState<string | null>(null);
  const feedbackKey = `${draftKey}/feedback`;
  const [feedbackByTask, setFeedbackByTask] = useState<Record<string, string>>(() => {
    try { return JSON.parse(sessionStorage.getItem(feedbackKey) ?? '{}') ?? {}; } catch { return {}; }
  });
  const [actionBusy, setActionBusy] = useState<Record<string, TaskActionType>>({});
  const locks = useRef(new Set<string>());
  const conflicts = useRef(new Map<string, string>());
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const previewRequest = useRef(0);

  const [previewModal, setPreviewModal] = useState<{
    name: string;
    content: string;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const handleOpenCodePreview = async (artifact: TaskArtifact) => {
    const request = ++previewRequest.current;
    if (artifact.preview_content !== undefined) {
      setPreviewModal({
        name: artifact.name,
        content: artifact.preview_content,
        loading: false,
        error: null,
      });
      return;
    }
    setPreviewModal({
      name: artifact.name,
      content: '',
      loading: true,
      error: null,
    });
    try {
      const text = await api.fetchArtifactText(artifact.download_url);
      if (request !== previewRequest.current) return;
      setPreviewModal({
        name: artifact.name,
        content: text,
        loading: false,
        error: null,
      });
    } catch (err) {
      if (request !== previewRequest.current) return;
      setPreviewModal({
        name: artifact.name,
        content: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Gagal memuat isi file',
      });
    }
  };

  const handleDownloadArtifact = async (artifact: TaskArtifact) => {
    if (artifact.preview_content !== undefined && artifact.download_url.startsWith('#demo-')) {
      const blob = new Blob([artifact.preview_content], { type: artifact.mime_type || 'text/plain' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = artifact.name;
      a.click();
      URL.revokeObjectURL(blobUrl);
      onNotify?.(`Mengunduh ${artifact.name}`, 'info');
      return;
    }
    let url: string;
    try {
      url = artifact.download_url.startsWith('/')
        ? URL.createObjectURL(await api.fetchArtifactBlob(artifact.download_url))
        : api.resolveArtifactUrl(artifact.download_url);
    } catch {
      onNotify?.('Gagal mengunduh file', 'error');
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = artifact.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
    if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const handleCopyPreview = async () => {
    if (!previewModal?.content) return;
    try {
      await navigator.clipboard.writeText(previewModal.content);
      onNotify?.('Kode disalin ke clipboard', 'success');
    } catch {
      onNotify?.('Gagal menyalin kode', 'error');
    }
  };

  useEffect(() => {
    feedEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, division?.id]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (division && role !== 'viewer') void submit(selectedAgentId);
  };

  const updateFeedback = (taskId: string, value: string) => {
    setFeedbackByTask((current) => {
      const next = { ...current };
      if (value) next[taskId] = value;
      else delete next[taskId];
      try { sessionStorage.setItem(feedbackKey, JSON.stringify(next)); } catch { /* Draf tetap di memori. */ }
      return next;
    });
  };

  const handleAction = async (message: Message, action: TaskActionType, feedback?: string) => {
    const taskId = message.task_id;
    const proposal = getPendingAction(message.output_result);
    const revision = decisionVersion(message);
    if (role === 'viewer' || message.status !== 'waiting_approval' ||
      locks.current.has(taskId) || conflicts.current.get(taskId) === revision) return;
    locks.current.add(taskId);
    setActionBusy((current) => ({ ...current, [taskId]: action }));
    setActionErrors((current) => ({ ...current, [taskId]: '' }));
    try {
      await onTaskAction(taskId, {
        action,
        ...(feedback !== undefined ? { feedback } : {}),
        ...(proposal ? { proposal_id: proposal.proposal_id } : {}),
      });
      setRevisingTaskId((current) => current === taskId ? null : current);
      updateFeedback(taskId, '');
    } catch (error) {
      let message = errorMessage(error, 'Gagal memproses keputusan');
      if (error instanceof ApiError && error.status === 409) {
        conflicts.current.set(taskId, revision);
        message = error.code === 'STALE_PROPOSAL'
          ? 'Proposal sudah berubah atau kedaluwarsa (HTTP 409). Periksa proposal terbaru.'
          : error.code === 'TASK_STATE_CONFLICT'
            ? 'Status tugas sudah berubah (HTTP 409). Periksa tugas terbaru.'
            : `${message}. Periksa tugas terbaru sebelum mengambil keputusan.`;
        void onConflict();
      }
      setActionErrors((current) => ({ ...current, [taskId]: message }));
    } finally {
      locks.current.delete(taskId);
      setActionBusy((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
    }
  };

  const closePreview = () => {
    previewRequest.current++;
    setPreviewModal(null);
  };

  if (!division) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-neu p-6 text-center">
        <div className="neu-raised flex h-14 w-14 items-center justify-center rounded-2xl text-neu-secondary">
          <Terminal className="h-6 w-6" />
        </div>
        <p className="mt-4 text-sm font-semibold text-neu-primary">Belum Ada Divisi Dipilih</p>
        <p className="mt-1 text-xs text-neu-secondary">
          {role === 'admin' ? 'Pilih atau buat divisi di menu samping.' : 'Pilih divisi di menu samping untuk membuka percakapan.'}
        </p>
      </div>
    );
  }

  const agentMap = new Map(agents.map((a) => [a.id, a]));

  return (
    <div className="flex h-full min-h-0 flex-col bg-neu">
      {/* Channel Utility Bar */}
      <div className="flex items-center justify-between border-b neu-divider px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="neu-static rounded-full px-2.5 py-0.5 font-mono text-[10px] tracking-wider text-neu-secondary"
            title="Jumlah agen AI di divisi ini"
          >
            {agents.length} Agen
          </span>
          <span className="truncate text-xs text-neu-secondary">
            Kirim perintah, pantau log kerja agen, dan setujui hasilnya
          </span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Segarkan percakapan"
          className="neu-btn-sm flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono text-[11px] font-medium text-neu-primary"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-neu-accent ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{loading ? 'Menyegarkan...' : 'Segarkan'}</span>
        </button>
      </div>

      {feedError && <div role="alert" className="border-b neu-divider px-4 py-2 text-xs text-neu-rose sm:px-6">
        Gagal menyegarkan percakapan. {feedError}
      </div>}
      <div aria-busy={loading} className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
        {loading && messages.length === 0 ? (
          <p role="status" className="p-4 text-center text-sm text-neu-secondary">Memuat percakapan…</p>
        ) : feedError && messages.length === 0 ? (
          <p className="p-4 text-center text-sm text-neu-secondary">Gunakan tombol Segarkan untuk mencoba lagi.</p>
        ) : messages.length === 0 ? (
          <div className="neu-inset mx-auto mt-10 max-w-sm rounded-2xl p-6 text-center">
            <Terminal className="mx-auto mb-3 h-7 w-7 text-neu-secondary" />
            <h3 className="text-sm font-semibold text-neu-primary">Ruang Chat Siap</h3>
            {agents.length === 0 ? (
              <>
                <p className="mt-1.5 text-xs text-neu-secondary">
                  Belum ada agen di divisi <strong>#{division.name}</strong>.
                </p>
                {role === 'admin' && <button
                  type="button"
                  onClick={onNavigateToAgents}
                  className="neu-btn mx-auto mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-accent"
                >
                  <Plus className="h-4 w-4" />
                  Buat Agen Pertama
                </button>}
              </>
            ) : (
              <p className="mt-1 text-xs text-neu-secondary">
                {role === 'viewer' ? 'Tugas akan muncul di sini setelah dikirim.' : 'Pilih agen di bawah lalu kirim perintah pertamamu.'}
              </p>
            )}
          </div>
        ) : (
          messages.map((msg) => {
            const statusMeta = getStatusMeta(msg.status);
            const proposal = getPendingAction(msg.output_result);
            const hasProposal = !!msg.output_result && typeof msg.output_result === 'object' &&
              'pending_action' in msg.output_result && msg.output_result.pending_action != null;
            const output = hasProposal
              ? Object.fromEntries(Object.entries(msg.output_result as object).filter(([key]) => key !== 'pending_action'))
              : msg.output_result;
            const { primaryText, extraJson } = extractOutputDisplay(output);
            const logsOpen = !!expandedLogs[msg.task_id];
            const agent = agentMap.get(msg.agent_id);
            const nextAgent = agent?.next_agent_id
              ? agentMap.get(agent.next_agent_id)
              : undefined;
            const busyAction = actionBusy[msg.task_id];
            const blocked = conflicts.current.get(msg.task_id) === decisionVersion(msg) || (hasProposal && !proposal);
            const busy = !!busyAction || blocked;
            const feedbackDraft = feedbackByTask[msg.task_id] ?? '';

            return (
              <article key={msg.task_id} aria-label={`Tugas ${msg.task_id}`} className="space-y-4">
                {/* User Command Panel (Extruded, Right-Aligned) */}
                <div className="flex justify-end">
                  <div className="neu-raised max-w-[88%] rounded-2xl px-4 py-3 sm:max-w-[72%]">
                    <div className="mb-1.5 flex items-center justify-between gap-4 font-mono text-[10px]">
                      <span className="font-semibold tracking-wide text-neu-accent">
                        @{msg.agent_name}
                      </span>
                      <span className="text-neu-secondary">{formatTime(msg.created_at)}</span>
                    </div>
                    <p className="break-words whitespace-pre-wrap text-sm leading-relaxed text-neu-primary">
                      {msg.instruction}
                    </p>
                  </div>
                </div>

                {/* Agent Output & Approval Card (Extruded, Left-Aligned) */}
                <div className="flex items-start gap-3">
                  <div className="neu-raised-sm mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-neu-accent">
                    <Command className="h-4 w-4" />
                  </div>

                  <div className="neu-raised min-w-0 flex-1 max-w-[90%] rounded-2xl p-4 sm:max-w-[80%]">
                    {/* Card Header */}
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-semibold tracking-wide text-neu-primary">
                          {msg.agent_name}
                        </span>
                        <span className="neu-static inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium">
                          <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.ledClass}`} />
                          <span className={statusMeta.textClass}>{statusMeta.label}</span>
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-neu-secondary">
                        #{msg.task_id.slice(0, 8)}
                      </span>
                    </div>

                    {/* Primary Output Text */}
                    {primaryText ? (
                      <div className="break-words whitespace-pre-wrap text-sm leading-relaxed text-neu-primary">
                        {primaryText}
                      </div>
                    ) : !extraJson ? (
                      <div className="flex items-center gap-2 font-mono text-xs text-neu-secondary">
                        {msg.status === 'queued' || msg.status === 'running' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-neu-accent" />
                            <span>
                              {msg.status === 'queued'
                                ? 'Menunggu giliran worker...'
                                : 'Agen sedang mengerjakan tugas...'}
                            </span>
                          </>
                        ) : (
                          <span>Belum ada hasil output.</span>
                        )}
                      </div>
                    ) : null}

                    {/* Extra Structured Payload in Inset Well */}
                    {extraJson && (
                      <pre className="neu-inset mt-3 overflow-x-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-neu-primary">
                        {extraJson}
                      </pre>
                    )}

                    {/* Phase 3: Hasil File & Media (Inline Video / Image / Code Artifacts) */}
                    {(() => {
                      const taskArtifacts = artifactsByTask[msg.task_id] ?? [];
                      if (taskArtifacts.length === 0) return null;
                      return (
                        <div className="mt-3.5 space-y-2.5 border-t neu-divider pt-3">
                          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
                            <FileCode2 className="h-3.5 w-3.5 text-neu-accent" />
                            <span>Hasil File & Media ({taskArtifacts.length})</span>
                          </div>

                          <div className="space-y-2.5">
                            {taskArtifacts.map((artifact) => {
                              if (isVideoArtifact(artifact)) {
                                return (
                                  <div
                                    key={artifact.name}
                                    className="neu-inset space-y-2 rounded-xl p-2.5"
                                  >
                                    <ArtifactMedia artifact={artifact} video />
                                    <div className="flex items-center justify-between gap-2 px-1">
                                      <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
                                        <Film className="h-3.5 w-3.5 shrink-0 text-neu-accent" />
                                        <span className="truncate text-neu-primary">
                                          {artifact.name}
                                        </span>
                                        <span className="shrink-0 text-[10px] text-neu-secondary">
                                          ({formatBytes(artifact.size_bytes)})
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadArtifact(artifact)}
                                        className="neu-btn-sm flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[10px] font-medium text-neu-primary hover:text-neu-accent"
                                      >
                                        <Download className="h-3 w-3" />
                                        Unduh
                                      </button>
                                    </div>
                                  </div>
                                );
                              }

                              if (isImageArtifact(artifact)) {
                                return (
                                  <div
                                    key={artifact.name}
                                    className="neu-inset space-y-2 rounded-xl p-2.5"
                                  >
                                    <ArtifactMedia artifact={artifact} video={false} />
                                    <div className="flex items-center justify-between gap-2 px-1">
                                      <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
                                        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-neu-accent" />
                                        <span className="truncate text-neu-primary">
                                          {artifact.name}
                                        </span>
                                        <span className="shrink-0 text-[10px] text-neu-secondary">
                                          ({formatBytes(artifact.size_bytes)})
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadArtifact(artifact)}
                                        className="neu-btn-sm flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[10px] font-medium text-neu-primary hover:text-neu-accent"
                                      >
                                        <Download className="h-3 w-3" />
                                        Unduh
                                      </button>
                                    </div>
                                  </div>
                                );
                              }

                              return (
                                <div
                                  key={artifact.name}
                                  className="neu-inset flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
                                >
                                  <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
                                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-neu-accent" />
                                    <span className="truncate font-medium text-neu-primary">
                                      {artifact.name}
                                    </span>
                                    <span className="shrink-0 text-[10px] text-neu-secondary">
                                      {formatBytes(artifact.size_bytes)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {isCodeOrTextArtifact(artifact) && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenCodePreview(artifact)}
                                        className="neu-btn-sm flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[10px] font-medium text-neu-accent"
                                      >
                                        <Eye className="h-3 w-3" />
                                        Lihat Kode
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadArtifact(artifact)}
                                      className="neu-btn-sm flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[10px] font-medium text-neu-primary hover:text-neu-accent"
                                    >
                                      <Download className="h-3 w-3" />
                                      Unduh
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Operator Feedback in Inset Well */}
                    {msg.feedback && (
                      <div className="neu-inset mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-xs">
                        <span className="led-amber mt-1 h-1.5 w-1.5 shrink-0 rounded-full" />
                        <div className="text-neu-secondary">
                          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-neu-amber">
                            Catatan Revisi:{' '}
                          </span>
                          <span className="text-neu-primary">{msg.feedback}</span>
                        </div>
                      </div>
                    )}

                    {/* Collapsible Execution Logs (Inset Well) */}
                    {msg.logs && msg.logs.length > 0 && (
                      <div className="mt-3.5 border-t neu-divider pt-3">
                        <button
                          onClick={() =>
                            setExpandedLogs((prev) => ({
                              ...prev,
                              [msg.task_id]: !prev[msg.task_id],
                            }))
                          }
                          className="flex items-center gap-1.5 font-mono text-[11px] text-neu-secondary hover:text-neu-primary"
                        >
                          {logsOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <Terminal className="h-3 w-3" />
                          <span>Log Eksekusi ({msg.logs.length})</span>
                        </button>

                        {logsOpen && (
                          <div className="neu-inset mt-2.5 space-y-1.5 rounded-xl p-3 font-mono text-[11px]">
                            {msg.logs.map((log, idx) => (
                              <div key={idx} className="flex items-start gap-2">
                                <span className="shrink-0 text-neu-muted">
                                  {formatTime(log.created_at)}
                                </span>
                                <span
                                  className={`shrink-0 uppercase ${
                                    log.level === 'error'
                                      ? 'text-neu-rose'
                                      : log.level === 'warn'
                                        ? 'text-neu-amber'
                                        : 'text-neu-accent'
                                  }`}
                                >
                                  [{log.level}]
                                </span>
                                <span className="text-neu-primary">{log.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {proposal && (
                      <section aria-label="Rincian proposal aksi" className="neu-inset mt-4 min-w-0 space-y-2 rounded-xl p-3 text-xs">
                        <h3 className="font-semibold text-neu-primary">
                          {msg.status === 'waiting_approval' ? 'Proposal aksi' : 'Proposal terakhir'} · Versi {proposal.version}
                        </h3>
                        <dl className="space-y-1 break-words text-neu-secondary">
                          <div><dt className="inline font-semibold">Alat </dt><dd className="inline font-mono">{proposal.tool}</dd></div>
                          <div><dt className="inline font-semibold">Tujuan </dt><dd className="inline">{proposal.target_label}</dd></div>
                          <div><dt className="inline font-semibold">Ringkasan </dt><dd className="inline">{proposal.summary}</dd></div>
                          <div><dt className="inline font-semibold">ID proposal </dt><dd className="inline break-all font-mono">{proposal.proposal_id}</dd></div>
                        </dl>
                      </section>
                    )}
                    {hasProposal && !proposal && <p role="alert" className="mt-3 text-xs text-neu-rose">
                      Rincian proposal tidak lengkap. Segarkan percakapan sebelum mengambil keputusan.
                    </p>}
                    {actionErrors[msg.task_id] && <p role="alert" className="mt-3 break-words text-xs text-neu-rose">
                      {actionErrors[msg.task_id]}
                    </p>}
                    {role !== 'viewer' && msg.status === 'waiting_approval' && (
                      <div className="mt-4 space-y-3 border-t neu-divider pt-3.5">
                        {nextAgent && !hasProposal && (
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-neu-secondary">
                            <GitBranch className="h-3.5 w-3.5 text-neu-emerald" />
                            <span>
                              Jika disetujui, otomatis lanjut ke{' '}
                              <strong className="text-neu-primary">@{nextAgent.name}</strong>
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(msg, 'approve')}
                            className="neu-btn-sm flex flex-1 items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 font-mono text-xs font-semibold text-neu-emerald sm:flex-none"
                          >
                            <span className="led-emerald h-1.5 w-1.5 rounded-full" />
                            {busyAction === 'approve' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            {busyAction === 'approve' ? 'Menyetujui...' : 'Setujui'}
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setRevisingTaskId((curr) =>
                                curr === msg.task_id ? null : msg.task_id,
                              )
                            }
                            className={`neu-btn-sm flex flex-1 items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 font-mono text-xs font-semibold text-neu-amber sm:flex-none ${
                              revisingTaskId === msg.task_id ? 'neu-pressed' : ''
                            }`}
                          >
                            <span className="led-amber h-1.5 w-1.5 rounded-full" />
                            {busyAction === 'revise' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                            Revisi
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(msg, 'reject')}
                            className="neu-btn-sm flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 font-mono text-xs font-semibold text-neu-rose"
                          >
                            <span className="led-rose h-1.5 w-1.5 rounded-full" />
                            {busyAction === 'reject' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                            {busyAction === 'reject' ? 'Menolak...' : 'Tolak'}
                          </button>
                        </div>

                        {revisingTaskId === msg.task_id && (
                          <div className="flex flex-wrap gap-2.5 pt-1 sm:flex-nowrap">
                            <input
                              type="text"
                              value={feedbackDraft}
                              onChange={(e) => updateFeedback(msg.task_id, e.target.value)}
                              placeholder="Tulis catatan revisi untuk agen..."
                              aria-label="Catatan revisi"
                              disabled={!!busyAction}
                              className="neu-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={busy || !feedbackDraft.trim()}
                              title={
                                !feedbackDraft.trim()
                                  ? 'Tulis catatan revisi terlebih dahulu'
                                  : 'Kirim ulang tugas dengan revisi'
                              }
                              onClick={() =>
                                void handleAction(msg, 'revise', feedbackDraft.trim())
                              }
                              className="neu-btn-sm flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 font-mono text-xs font-semibold text-neu-amber"
                            >
                              {busyAction === 'revise' && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              Kirim Ulang
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
        <div ref={feedEndRef} />
      </div>

      {role !== 'viewer' && (
      <div className="border-t neu-divider bg-neu px-4 py-3.5 sm:px-6">
        {/* Agent Selector Pills */}
        <div className="mb-3 flex items-center gap-2 overflow-x-auto py-1">
          {activeAgents.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-neu-amber">
              <span>Belum ada agen aktif di divisi ini.</span>
              {role === 'admin' && <button
                type="button"
                onClick={onNavigateToAgents}
                className="inline-flex cursor-pointer items-center gap-1 font-semibold text-neu-accent underline decoration-dotted underline-offset-4 hover:text-neu-primary"
              >
                <span>Buka Agen AI</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>}
            </div>
          ) : (
            activeAgents.map((agent) => {
              const active = agent.id === selectedAgentId;
              return (
                <button
                  key={agent.id}
                  type="button"
                  disabled={sending}
                  aria-pressed={active}
                  onClick={() => updateDraft({ agentId: agent.id })}
                  className={`neu-btn-sm flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 font-mono text-xs font-medium ${
                    active ? 'neu-pressed text-neu-primary' : 'text-neu-secondary hover:text-neu-primary'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${active ? 'led-cyan' : 'led-off'}`}
                  />
                  <span>@{agent.name}</span>
                  {agent.schedule_cron && (
                    <span title={`Jadwal otomatis (cron): ${agent.schedule_cron}`}>
                      <Clock className="h-3 w-3 text-neu-secondary" />
                    </span>
                  )}
                  {agent.next_agent_id && (
                    <span title="Terhubung ke agen berikutnya">
                      <GitBranch className="h-3 w-3 text-neu-emerald" />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Optional JSON Payload Inset Well */}
        {showPayload && (
          <div className="mb-3">
            <textarea
              rows={2}
              value={payloadText}
              onChange={(e) => updateDraft({ payloadText: e.target.value })}
              aria-label="Data tambahan JSON"
              disabled={sending}
              placeholder='{"priority": "high"}'
              className="neu-input w-full rounded-xl px-3.5 py-2.5 font-mono text-xs"
            />
          </div>
        )}
        {commandError && <p role="alert" className="mb-2 break-words text-xs text-neu-rose">{commandError}</p>}

        {/* Inset Command Input Bar + Tactile Send */}
        <form onSubmit={handleSubmit} className="flex items-end gap-2.5">
          <button
            type="button"
            disabled={!selectedAgentId || sending}
            onClick={() => updateDraft({ showPayload: !showPayload })}
            aria-label="Data tambahan"
            aria-expanded={showPayload}
            title={
              !selectedAgentId
                ? 'Buat agen di divisi ini terlebih dahulu'
                : 'Lampirkan data JSON tambahan (opsional)'
            }
            className={`neu-btn-sm flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
              showPayload && selectedAgentId
                ? 'neu-pressed text-neu-accent'
                : 'text-neu-secondary hover:text-neu-primary'
            }`}
          >
            <Braces className="h-4 w-4" />
          </button>

          <textarea
            rows={1}
            value={instruction}
            onChange={(e) => updateDraft({ instruction: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            title={!selectedAgentId ? 'Buat agen di divisi ini terlebih dahulu' : undefined}
            placeholder={
              selectedAgentId
                ? `Tulis perintah untuk @${agentMap.get(selectedAgentId)?.name ?? 'agen'}...`
                : 'Buat agen di divisi ini terlebih dahulu...'
            }
            disabled={sending}
            aria-label="Perintah"
            className="neu-input max-h-28 min-h-[44px] min-w-0 flex-1 resize-none rounded-2xl px-4 py-2.5 text-sm"
          />

          <button
            type="submit"
            disabled={!selectedAgentId || !instruction.trim() || sending}
            title={
              !selectedAgentId
                ? 'Buat agen di divisi ini terlebih dahulu'
                : !instruction.trim()
                  ? 'Ketik perintah terlebih dahulu'
                  : 'Kirim perintah'
            }
            className="neu-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neu-accent"
            aria-label="Kirim perintah"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </form>
      </div>)}

      {/* Modal Pratinjau Kode / File */}
      {previewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={closePreview}
          />
          <div
            role="dialog"
            aria-modal="true"
            className="neu-raised relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl p-5"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <FileCode2 className="h-4 w-4 shrink-0 text-neu-accent" />
                <h3 className="truncate font-mono text-xs font-semibold text-neu-primary">
                  {previewModal.name}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {!previewModal.loading && !previewModal.error && (
                  <button
                    type="button"
                    onClick={handleCopyPreview}
                    className="neu-btn-sm flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-[11px] font-medium text-neu-accent"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Salin
                  </button>
                )}
                <button
                  type="button"
                  onClick={closePreview}
                  className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary hover:text-neu-primary"
                  aria-label="Tutup pratinjau"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="neu-inset min-h-0 flex-1 overflow-auto rounded-xl p-4">
              {previewModal.loading ? (
                <div className="flex items-center justify-center gap-2 py-10 font-mono text-xs text-neu-secondary">
                  <Loader2 className="h-4 w-4 animate-spin text-neu-accent" />
                  <span>Memuat isi file...</span>
                </div>
              ) : previewModal.error ? (
                <div className="font-mono text-xs text-neu-rose">{previewModal.error}</div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-neu-primary">
                  {previewModal.content}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
