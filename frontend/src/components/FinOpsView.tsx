import { Activity, Hash, RefreshCw, Terminal } from 'lucide-react';
import type { UsageSummary } from '../types/api';
import { formatCompactNumber, formatNumber, formatUsd } from '../lib/format';

interface FinOpsViewProps {
  usage: UsageSummary | null;
  loading: boolean;
  onRefresh: () => void;
}

export function FinOpsView({ usage, loading, onRefresh }: FinOpsViewProps) {
  const totalBudget =
    usage?.by_division.reduce((acc, d) => acc + (d.budget_usd || 0), 0) ?? 0;
  const totalRatio =
    totalBudget > 0 && usage ? Math.min(100, (usage.month_cost_usd / totalBudget) * 100) : 0;

  return (
    <div className="h-full overflow-y-auto bg-neu p-4 sm:p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neu-primary">Pantau Biaya</h2>
            <p className="text-xs text-neu-secondary">
              Pemantauan biaya penggunaan AI secara langsung dan batas anggaran bulanan tiap divisi
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="neu-btn-sm flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-mono text-xs font-medium text-neu-primary"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-neu-accent ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Menyegarkan...' : 'Segarkan'}
          </button>
        </div>

        {/* Extruded KPI Meter Cards */}
        <div className="grid gap-5 sm:grid-cols-3">
          <div className="neu-raised rounded-2xl p-5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
              <span>Biaya Hari Ini</span>
              <span className="led-emerald h-2 w-2 rounded-full" />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold tracking-tight text-neu-primary">
              {formatUsd(usage?.today_cost_usd ?? 0)}
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-neu-secondary">
              Total 24 jam terakhir
            </p>
          </div>

          <div className="neu-raised rounded-2xl p-5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
              <span>Biaya Bulan Ini</span>
              <span
                className={`h-2 w-2 rounded-full ${
                  totalRatio >= 95
                    ? 'led-rose'
                    : totalRatio >= 75
                      ? 'led-amber'
                      : 'led-cyan'
                }`}
              />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold tracking-tight text-neu-primary">
              {formatUsd(usage?.month_cost_usd ?? 0)}
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-neu-secondary">
              {totalBudget > 0
                ? `${totalRatio.toFixed(1)}% dari batas ${formatUsd(totalBudget, 0)}`
                : 'Belum ada batas anggaran'}
            </p>
          </div>

          <div className="neu-raised rounded-2xl p-5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neu-secondary">
              <span>Total Token</span>
              <Activity className="h-3.5 w-3.5 text-neu-accent" />
            </div>
            <div className="mt-3 font-mono text-2xl font-semibold tracking-tight text-neu-primary">
              {formatCompactNumber(usage?.total_tokens ?? 0)}
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-neu-secondary">
              {formatNumber(usage?.total_tokens ?? 0)} token masuk & keluar
            </p>
          </div>
        </div>

        {/* Per-Division Budget Utilization with Carved Inset Tracks */}
        <div className="neu-raised rounded-2xl p-5">
          <div className="mb-5 flex items-center gap-2">
            <Terminal className="h-4 w-4 text-neu-accent" />
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-neu-primary">
              Penggunaan Anggaran per Divisi
            </h3>
          </div>

          {!usage || usage.by_division.length === 0 ? (
            <div className="neu-inset rounded-xl py-8 text-center font-mono text-xs text-neu-secondary">
              Belum ada catatan penggunaan biaya.
            </div>
          ) : (
            <div className="space-y-5">
              {usage.by_division.map((div) => {
                const pct =
                  div.budget_usd > 0
                    ? Math.min(100, (div.cost_usd / div.budget_usd) * 100)
                    : 0;
                const barColor =
                  pct >= 95
                    ? 'bg-[#F43F5E]'
                    : pct >= 75
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#10B981]';
                const ledColor =
                  pct >= 95 ? 'led-rose' : pct >= 75 ? 'led-amber' : 'led-emerald';

                return (
                  <div key={div.division_id} className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-medium text-neu-primary">
                        <Hash className="h-3.5 w-3.5 text-neu-secondary" />
                        {div.division_name}
                      </span>
                      <span className="flex items-center gap-2 font-mono text-[11px] text-neu-secondary">
                        <span className={`h-1.5 w-1.5 rounded-full ${ledColor}`} />
                        <strong className="text-neu-primary">{formatUsd(div.cost_usd)}</strong> /{' '}
                        {div.budget_usd === 0 ? 'Tanpa batas' : formatUsd(div.budget_usd) + ' (' + pct.toFixed(0) + '%)'}
                        {div.budget_usd > 0 && div.cost_usd >= div.budget_usd && ' · Anggaran habis'}
                      </span>
                    </div>
                    {/* Carved Inset Progress Track */}
                    <div className="neu-inset h-3 w-full overflow-hidden rounded-full p-0.5">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
