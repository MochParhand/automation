import type { TaskStatus } from '../types/api';

export function formatUsd(amount: number, decimals = 2): string {
  if (!Number.isFinite(amount)) return '$0.00';
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(5)}`;
  }
  return `$${amount.toFixed(decimals)}`;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('en-US').format(n);
}

export function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function getStatusMeta(status: TaskStatus): {
  label: string;
  textClass: string;
  ledClass: string;
} {
  switch (status) {
    case 'queued':
      return {
        label: 'Antre',
        textClass: 'text-neu-secondary',
        ledClass: 'led-off',
      };
    case 'running':
      return {
        label: 'Dikerjakan',
        textClass: 'text-neu-accent',
        ledClass: 'led-cyan animate-pulse',
      };
    case 'waiting_approval':
      return {
        label: 'Perlu Persetujuan',
        textClass: 'text-neu-amber',
        ledClass: 'led-amber animate-pulse',
      };
    case 'approved':
      return {
        label: 'Disetujui',
        textClass: 'text-neu-emerald',
        ledClass: 'led-emerald',
      };
    case 'rejected':
      return {
        label: 'Ditolak',
        textClass: 'text-neu-rose',
        ledClass: 'led-rose',
      };
    case 'failed':
      return {
        label: 'Gagal',
        textClass: 'text-neu-rose',
        ledClass: 'led-rose',
      };
  }
}

export function extractOutputDisplay(output: unknown): {
  primaryText: string | null;
  extraJson: string | null;
} {
  if (output === null || output === undefined) {
    return { primaryText: null, extraJson: null };
  }
  if (typeof output === 'string') {
    return { primaryText: output, extraJson: null };
  }
  if (typeof output === 'object' && !Array.isArray(output)) {
    const obj = output as Record<string, unknown>;
    const textKey = ['content', 'summary', 'draft', 'result', 'text', 'message', 'output'].find(
      (k) => typeof obj[k] === 'string' && (obj[k] as string).trim().length > 0,
    );
    if (textKey) {
      const rest = Object.fromEntries(Object.entries(obj).filter(([k]) => k !== textKey && k !== "delegations"));
      return {
        primaryText: obj[textKey] as string,
        extraJson: Object.keys(rest).length > 0 ? JSON.stringify(rest, null, 2) : null,
      };
    }
  }
  return { primaryText: null, extraJson: JSON.stringify(output, null, 2) };
}
