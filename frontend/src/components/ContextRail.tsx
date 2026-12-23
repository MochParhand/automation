import { X } from 'lucide-react';
import { useEffect } from 'react';
import type {
  Agent,
  Message,
  Division,
  LlmProvider,
  TaskArtifact,
  UsageSummary,
} from '../types/api';
import { formatUsd } from '../lib/format';

interface ContentFactoryRailSummary {
  active: boolean;
  mode: 'demo' | 'live';
  connectedCount: number;
  totalIntegrations: number;
  activeJobsCount: number;
  pendingLibraryCount: number;
  onOpenIntegrations: () => void;
  onOpenStudio: () => void;
}

interface ContextRailProps {
  division: Division | null;
  divisions: Division[];
  agents: Agent[];
  providers: LlmProvider[];
  messages: Message[];
  artifactsByTask: Record<string, TaskArtifact[]>;
  usage: UsageSummary | null;
  compactOpen: boolean;
  onCloseCompact: () => void;
  onSelectChat: () => void;
  onSelectFinOps: () => void;
  contentFactory?: ContentFactoryRailSummary;
}

export function ContextRail({
  division,
  divisions,
  agents,
  providers,
  messages,
  artifactsByTask,
  usage,
  compactOpen,
  onCloseCompact,
  onSelectChat,
  onSelectFinOps,
  contentFactory,
}: ContextRailProps) {
  useEffect(() => {
    if (!compactOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseCompact();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [compactOpen, onCloseCompact]);

  const providerById = new Map(providers.map((p) => [p.id, p]));
  const pendingTasks = messages.filter((m) => m.status === 'waiting_approval');
  const waitingAgentIds = new Set(pendingTasks.map((m) => m.agent_id));
  const runningAgentIds = new Set(
    messages.filter((m) => m.status === 'running' || m.status === 'queued').map((m) => m.agent_id),
  );

  const divUsage = division
    ? usage?.by_division.find((d) => d.division_id === division.id)
    : undefined;
  const spentMonth = divUsage?.cost_usd ?? 0;
  const budgetMonth = division?.monthly_budget_usd ?? divUsage?.budget_usd ?? 0;
  const pct = budgetMonth > 0 ? Math.min(100, Math.round((spentMonth / budgetMonth) * 100)) : 0;
  const totalDivisionBudget = divisions.reduce((sum, d) => sum + (d.monthly_budget_usd || 0), 0);

  return (
    <>
    {compactOpen && <button type="button" aria-label="Tutup panel konteks dari luar"
      onClick={onCloseCompact} className="fixed inset-0 z-30 bg-black/40 xl:hidden" />}
    <aside
      id="division-context"
      aria-label="Panel konteks divisi"
      className={`app-context-rail h-full w-[min(100%,300px)] shrink-0 flex-col gap-5 overflow-y-auto overscroll-contain border-l neu-divider p-4 xl:static xl:flex xl:w-[300px] ${
        compactOpen ? 'fixed inset-y-0 right-0 z-40 flex' : 'hidden'
      }`}
    >
      {compactOpen && <div className="flex items-center justify-between gap-3 xl:hidden">
        <h2 className="text-sm font-semibold text-neu-primary">Konteks divisi</h2>
        <button type="button" autoFocus onClick={onCloseCompact} aria-label="Tutup panel konteks"
          className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg">
          <X className="h-4 w-4" />
        </button>
      </div>}
      {contentFactory?.active && (
        <section className="neu-raised flex flex-col gap-2.5 rounded-lg p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neu-muted">
              AI Content Factory
            </h2>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                contentFactory.mode === 'demo' ? 'badge-warn' : 'badge-ok'
              }`}
            >
              {contentFactory.mode === 'demo' ? 'DEMO' : 'LIVE'}
            </span>
          </div>
          <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
            <div className="flex items-center justify-between text-neu-secondary">
              <span>Akun terhubung</span>
              <span className="font-semibold text-neu-primary">
                {contentFactory.connectedCount}/{contentFactory.totalIntegrations}
              </span>
            </div>
            <div className="flex items-center justify-between text-neu-secondary">
              <span>Pipeline aktif</span>
              <span className="font-semibold text-neu-primary">
                {contentFactory.activeJobsCount}
              </span>
            </div>
            <div className="flex items-center justify-between text-neu-secondary">
              <span>Perlu approval</span>
              <span className="font-semibold text-neu-amber">
                {contentFactory.pendingLibraryCount}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={contentFactory.onOpenIntegrations}
              className="neu-btn-sm rounded-md py-1.5 text-center text-[11px] font-medium text-neu-primary"
            >
              Integrasi
            </button>
            <button
              type="button"
              onClick={contentFactory.onOpenStudio}
              className="neu-btn-sm rounded-md py-1.5 text-center text-[11px] font-medium text-neu-accent"
            >
              Studio
            </button>
          </div>
        </section>
      )}

      {/* Active Division Agents */}
      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neu-muted">
            Agen Divisi Aktif
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-neu-muted">
            {agents.length}
          </span>
        </div>

        {agents.length === 0 ? (
          <div className="neu-raised rounded-lg px-3 py-4 text-center text-xs text-neu-muted">
            Belum ada agen di divisi ini.
          </div>
        ) : (
          <ul className="space-y-2">
            {agents.map((agent) => {
              const provider = providerById.get(agent.primary_provider_id);
              const isWaiting = waitingAgentIds.has(agent.id);
              const isRunning = runningAgentIds.has(agent.id);
              const statusLabel = !agent.is_active
                ? 'Nonaktif'
                : isRunning
                  ? 'Bekerja'
                  : isWaiting
                    ? 'Menunggu'
                    : 'Siaga';
              const statusClass = !agent.is_active
                ? 'text-neu-muted'
                : isRunning
                  ? 'text-neu-accent'
                  : isWaiting
                    ? 'text-neu-amber'
                    : 'text-neu-emerald';

              return (
                <li
                  key={agent.id}
                  className="neu-raised flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-medium text-neu-primary">
                      @{agent.name}
                    </div>
                    <div className="truncate text-[11px] text-neu-muted">
                      {provider?.model_name ?? agent.role}
                    </div>
                  </div>
                  <span className={`shrink-0 text-[11px] font-medium ${statusClass}`}>
                    {statusLabel}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Pending Approval Queue */}
      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neu-muted">
            Antrean Persetujuan
          </h2>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
              pendingTasks.length > 0 ? 'badge-warn' : 'neu-static text-neu-muted'
            }`}
          >
            {pendingTasks.length}
          </span>
        </div>

        {pendingTasks.length === 0 ? (
          <div className="neu-raised rounded-lg px-3 py-4 text-center text-xs text-neu-muted">
            Tidak ada tugas menunggu persetujuan.
          </div>
        ) : (
          <ul className="space-y-2">
            {pendingTasks.slice(0, 5).map((task) => {
              const firstArtifact = artifactsByTask[task.task_id]?.[0];
              return (
                <li key={task.task_id}>
                  <button
                    type="button"
                    onClick={onSelectChat}
                    className="neu-btn-sm flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left"
                  >
                    <span className="truncate font-mono text-xs font-medium text-neu-primary">
                      @{task.agent_name}
                      {firstArtifact ? ` · ${firstArtifact.name}` : ''}
                    </span>
                    <span className="line-clamp-2 text-[11px] leading-snug text-neu-secondary">
                      {task.instruction}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Monthly FinOps Budget */}
      <section className="neu-raised flex flex-col gap-3 rounded-lg p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neu-muted">
            FinOps Bulanan
          </h2>
          <span className="font-mono text-xs font-medium tabular-nums text-neu-primary">
            {budgetMonth > 0 ? `${pct}%` : '—'}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-lg font-semibold tabular-nums text-neu-primary">
            {formatUsd(spentMonth)}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-neu-muted">
            {budgetMonth > 0 ? `dari ${formatUsd(budgetMonth, 0)}/bln` : 'tanpa batas'}
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-neu-sep">
          <div
            className="h-full rounded-full transition-all duration-150"
            style={{
              width: `${pct}%`,
              backgroundColor:
                pct >= 90 ? 'var(--neu-rose)' : pct >= 70 ? 'var(--neu-amber)' : 'var(--btn-primary-bg)',
            }}
          />
        </div>

        <div className="space-y-1.5 border-t neu-divider pt-2.5 font-mono text-[11px] tabular-nums">
          <div className="flex items-center justify-between text-neu-secondary">
            <span>Hari ini</span>
            <span className="text-neu-primary">{formatUsd(usage?.today_cost_usd ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between text-neu-secondary">
            <span>Total anggaran</span>
            <span className="text-neu-primary">{formatUsd(totalDivisionBudget, 0)}/bln</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onSelectFinOps}
          className="neu-btn-sm mt-0.5 w-full rounded-md py-1.5 text-center text-xs font-medium text-neu-secondary hover:text-neu-primary"
        >
          Lihat detail FinOps
        </button>
      </section>
    </aside>
    </>
  );
}
