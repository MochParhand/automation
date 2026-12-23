import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  DollarSign,
  Eye,
  FileText,
  Loader2,
  RotateCcw,
  StopCircle,
  XCircle,
} from 'lucide-react';
import type {
  ContentFactorySourceStatus,
  PipelineStage,
  PipelineStageKey,
  ProductionJob,
} from '../../types/contentFactory';
import { formatJakartaDateTime, PIPELINE_STAGE_DEFINITIONS } from '../../lib/contentFactoryApi';
import { formatUsd } from '../../lib/format';
import { DataModeBanner, platformLabel } from './ServiceLogos';

interface ProductionMonitorViewProps {
  readOnly: boolean;
  source: ContentFactorySourceStatus;
  jobs: ProductionJob[];
  onControlStage: (jobId: string, stageKey: PipelineStageKey, action: 'retry' | 'cancel') => Promise<void>;
  onOpenStudio: () => void;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}

function stageBadge(status: PipelineStage['status']) {
  switch (status) {
    case 'completed':
      return { label: 'Selesai', cls: 'badge-ok', dot: 'led-emerald' };
    case 'running':
      return { label: 'Berjalan', cls: 'neu-static text-neu-accent', dot: 'led-cyan animate-pulse' };
    case 'waiting_approval':
      return { label: 'Menunggu Persetujuan', cls: 'badge-warn', dot: 'led-amber' };
    case 'failed':
      return { label: 'Gagal', cls: 'neu-static text-neu-rose', dot: 'led-rose' };
    case 'cancelled':
      return { label: 'Dibatalkan', cls: 'neu-static text-neu-muted', dot: 'led-off' };
    default:
      return { label: 'Menunggu', cls: 'neu-static text-neu-secondary', dot: 'led-off' };
  }
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds} dtk`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m} mnt ${s} dtk`;
}

export function ProductionMonitorView({
  readOnly,
  source,
  jobs,
  onControlStage,
  onOpenStudio,
  onSwitchToDemo,
  onSwitchToLive,
}: ProductionMonitorViewProps) {
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [openLogs, setOpenLogs] = useState<Record<string, boolean>>({});
  const [busyStage, setBusyStage] = useState<string | null>(null);

  const activeJob = useMemo(() => {
    if (jobs.length === 0) return null;
    return jobs.find((j) => j.id === selectedJobId) ?? jobs[0];
  }, [jobs, selectedJobId]);

  const overallProgress = useMemo(() => {
    if (!activeJob || activeJob.stages.length === 0) return 0;
    const total = activeJob.stages.reduce((sum, s) => sum + s.progress, 0);
    return Math.round(total / activeJob.stages.length);
  }, [activeJob]);

  const handleAction = async (jobId: string, stageKey: PipelineStageKey, action: 'retry' | 'cancel') => {
    const key = `${jobId}:${stageKey}:${action}`;
    setBusyStage(key);
    try {
      await onControlStage(jobId, stageKey, action);
    } finally {
      setBusyStage(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <DataModeBanner
          source={source}
          onSwitchToDemo={onSwitchToDemo}
          onSwitchToLive={onSwitchToLive}
        />

        {/* Pipeline Flow Overview Strip */}
        <section className="neu-raised rounded-xl p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-neu-primary">Alur Pipeline 10 Tahap</h2>
              <p className="text-xs text-neu-secondary">
                Pantau progres, durasi, biaya, pratinjau hasil, dan log aman pada setiap tahap produksi.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenStudio}
              className="neu-btn-sm rounded-lg px-3 py-1.5 text-xs font-semibold text-neu-accent"
            >
              + Buat Project Baru
            </button>
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5 text-[11px]"
            aria-label="Urutan tahap produksi"
          >
            {PIPELINE_STAGE_DEFINITIONS.map((def, idx) => {
              const stage = activeJob?.stages.find((s) => s.key === def.key);
              const badge = stage ? stageBadge(stage.status) : null;
              return (
                <div key={def.key} className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium ${
                      badge ? badge.cls : 'neu-static text-neu-secondary'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${badge ? badge.dot : 'led-off'}`} />
                    {def.label}
                  </span>
                  {idx < PIPELINE_STAGE_DEFINITIONS.length - 1 && (
                    <ArrowRight className="h-3 w-3 text-neu-muted" aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {jobs.length === 0 ? (
          <div className="neu-inset rounded-xl px-6 py-12 text-center">
            <p className="text-sm font-semibold text-neu-primary">
              Belum ada pipeline produksi aktif
            </p>
            <p className="mt-1 text-xs text-neu-secondary">
              Buat project baru di Content Studio atau aktifkan Mode Demo untuk meninjau simulasi 10 tahap produksi.
            </p>
            <button
              type="button"
              onClick={onOpenStudio}
              className="neu-btn-sm mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-neu-accent"
            >
              Buka Content Studio
            </button>
          </div>
        ) : (
          <>
            {/* Job Selector */}
            {jobs.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {jobs.map((job) => {
                  const active = job.id === activeJob?.id;
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => setSelectedJobId(job.id)}
                      className={`neu-btn-sm rounded-xl px-3.5 py-2 text-left text-xs ${
                        active ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                      }`}
                    >
                      <div className="font-semibold text-neu-primary">{job.project_name}</div>
                      <div className="font-mono text-[10px] text-neu-muted">
                        {job.video_count} video · {job.platforms.map(platformLabel).join(', ')}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {activeJob && (
              <div className="space-y-4">
                {/* Active Job Header Summary */}
                <section className="neu-raised flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-neu-primary">{activeJob.project_name}</h3>
                      {activeJob.is_demo && (
                        <span className="badge-warn rounded px-2 py-0.5 font-mono text-[10px] font-semibold">
                          DEMO
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-neu-secondary">
                      {activeJob.category} · {activeJob.video_count} video · Platform:{' '}
                      {activeJob.platforms.map(platformLabel).join(', ')} · Dibuat{' '}
                      {formatJakartaDateTime(activeJob.created_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 font-mono text-xs">
                    <div>
                      <div className="text-[10px] uppercase text-neu-muted">Progres Total</div>
                      <div className="font-bold text-neu-primary">{overallProgress}%</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-neu-muted">Biaya / Batas</div>
                      <div className="font-bold text-neu-primary">
                        {formatUsd(activeJob.total_cost_usd)} / {formatUsd(activeJob.cost_limit_usd)}
                      </div>
                    </div>
                  </div>
                </section>

                {/* 10 Stage Detailed Cards */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {activeJob.stages.map((stage, idx) => {
                    const ui = stageBadge(stage.status);
                    const logKey = `${activeJob.id}:${stage.key}`;
                    const logsVisible = Boolean(openLogs[logKey]);
                    const retrying = busyStage === `${activeJob.id}:${stage.key}:retry`;
                    const cancelling = busyStage === `${activeJob.id}:${stage.key}:cancel`;
                    const canCancel =
                      stage.status === 'running' ||
                      stage.status === 'pending' ||
                      stage.status === 'waiting_approval';
                    const canRetry =
                      stage.status === 'failed' ||
                      stage.status === 'cancelled' ||
                      stage.status === 'completed';

                    return (
                      <article
                        key={stage.key}
                        data-testid={`monitor-stage-${stage.key}`}
                        className="neu-raised flex flex-col justify-between gap-3 rounded-xl p-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="neu-inset flex h-6 w-6 items-center justify-center rounded-md font-mono text-[11px] font-bold text-neu-secondary">
                                {idx + 1}
                              </span>
                              <h4 className="text-sm font-bold text-neu-primary">{stage.label}</h4>
                            </div>
                            <span
                              className={`${ui.cls} inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${ui.dot}`} />
                              {ui.label}
                            </span>
                          </div>

                          {/* Progress bar */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between font-mono text-[11px] text-neu-secondary">
                              <span>Progress</span>
                              <span>{stage.progress}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-neu-sep">
                              <div
                                className="h-full rounded-full transition-all duration-200"
                                style={{
                                  width: `${stage.progress}%`,
                                  backgroundColor:
                                    stage.status === 'failed'
                                      ? 'var(--neu-rose)'
                                      : stage.status === 'completed'
                                        ? 'var(--neu-emerald)'
                                        : 'var(--neu-accent)',
                                }}
                              />
                            </div>
                          </div>

                          {/* Duration & Cost */}
                          <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-neu-secondary">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5 text-neu-muted" />
                              Durasi: <strong className="text-neu-primary">{formatDuration(stage.duration_seconds)}</strong>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <DollarSign className="h-3.5 w-3.5 text-neu-muted" />
                              Biaya:{' '}
                              <strong className="text-neu-primary">
                                {stage.cost_usd !== null ? formatUsd(stage.cost_usd) : '—'}
                              </strong>
                            </span>
                          </div>

                          {/* Stage Preview */}
                          <div className="neu-inset rounded-lg p-2.5 text-xs">
                            <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neu-muted">
                              <Eye className="h-3 w-3" />
                              Preview Tahap
                            </div>
                            <p className="leading-relaxed text-neu-secondary">
                              {stage.preview ?? 'Belum ada pratinjau untuk tahap ini.'}
                            </p>
                          </div>

                          {/* Safe Logs Toggle */}
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setOpenLogs((prev) => ({ ...prev, [logKey]: !prev[logKey] }))
                              }
                              aria-expanded={logsVisible}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-neu-accent hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {logsVisible ? 'Sembunyikan log aman' : `Lihat log aman (${stage.safe_logs.length})`}
                            </button>
                            {logsVisible && (
                              <ul className="neu-inset mt-2 space-y-1 rounded-lg p-2.5 font-mono text-[11px] text-neu-secondary">
                                {stage.safe_logs.map((line, i) => (
                                  <li key={i} className="break-words">
                                    {line}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>

                        {/* Stage Actions: Retry & Cancel */}
                        <div className="flex flex-wrap items-center justify-end gap-2 border-t neu-divider pt-2.5">
                          <button
                            type="button"
                            disabled={readOnly || !canRetry || retrying || cancelling}
                            onClick={() => void handleAction(activeJob.id, stage.key, 'retry')}
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-primary"
                          >
                            {retrying ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5 text-neu-accent" />
                            )}
                            Retry
                          </button>
                          <button
                            type="button"
                            disabled={readOnly || !canCancel || retrying || cancelling}
                            onClick={() => void handleAction(activeJob.id, stage.key, 'cancel')}
                            className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-neu-rose"
                          >
                            {cancelling ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : stage.status === 'cancelled' ? (
                              <XCircle className="h-3.5 w-3.5" />
                            ) : (
                              <StopCircle className="h-3.5 w-3.5" />
                            )}
                            Cancel
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Compliance Footer */}
                <div className="neu-inset flex items-center gap-2 rounded-xl px-3.5 py-2 text-[11px] text-neu-muted">
                  <CheckCircle2 className="h-3.5 w-3.5 text-neu-emerald" />
                  <span>
                    Seluruh log tahap telah disanitasi di sisi server agar tidak pernah memuat API key, token OAuth, atau client secret.
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
