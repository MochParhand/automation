import { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Globe,
  Plus,
  X,
} from 'lucide-react';
import type {
  CalendarScheduleItem,
  ContentFactorySourceStatus,
  ContentLibraryItem,
  ContentPlatform,
  CreateCalendarSchedulePayload,
  IntegrationAccount,
} from '../../types/contentFactory';
import {
  DEFAULT_TIMEZONE,
  formatJakartaDateTime,
  getJakartaDateParts,
} from '../../lib/contentFactoryApi';
import { DataModeBanner, platformLabel, ServiceLogo } from './ServiceLogos';

interface ContentCalendarViewProps {
  readOnly: boolean;
  source: ContentFactorySourceStatus;
  items: CalendarScheduleItem[];
  library: ContentLibraryItem[];
  integrations: IntegrationAccount[];
  onCreateSchedule: (payload: CreateCalendarSchedulePayload) => Promise<void>;
  onSwitchToDemo: () => void;
  onSwitchToLive: () => void;
}

const PLATFORMS: ContentPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];
const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function statusLabel(status: CalendarScheduleItem['status']) {
  switch (status) {
    case 'published':
      return { text: 'Terbit', cls: 'badge-ok' };
    case 'scheduled':
      return { text: 'Terjadwal', cls: 'neu-static text-neu-accent' };
    case 'failed':
      return { text: 'Perlu Revisi', cls: 'neu-static text-neu-rose' };
    default:
      return { text: 'Menunggu Approval', cls: 'badge-warn' };
  }
}

export function ContentCalendarView({
  readOnly,
  source,
  items,
  library,
  integrations,
  onCreateSchedule,
  onSwitchToDemo,
  onSwitchToLive,
}: ContentCalendarViewProps) {
  const [year, setYear] = useState(2026);
  const [monthIndex, setMonthIndex] = useState(11); // Desember 2026 (matches current context & demo items)
  const [platformFilter, setPlatformFilter] = useState<'all' | ContentPlatform>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedContentId, setSelectedContentId] = useState('');
  const [selectedPlatform, setSelectedPlatform] = useState<ContentPlatform>('youtube');
  const [selectedAccount, setSelectedAccount] = useState('');
  const [scheduledLocal, setScheduledLocal] = useState('2026-12-28T19:00');
  const [saving, setSaving] = useState(false);

  const accountOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((item) => set.add(item.account_name));
    integrations
      .filter((acc) => acc.category === 'social_media' && acc.account_name)
      .forEach((acc) => set.add(acc.account_name!));
    return Array.from(set);
  }, [items, integrations]);

  const filteredItems = useMemo(() => {
    return items
      .filter((item) => {
        if (platformFilter !== 'all' && item.platform !== platformFilter) return false;
        if (accountFilter !== 'all' && item.account_name !== accountFilter) return false;
        return true;
      })
      .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  }, [items, platformFilter, accountFilter]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(Date.UTC(year, monthIndex, 1));
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    // Monday-first offset (0 = Mon ... 6 = Sun)
    const startOffset = (firstDay.getUTCDay() + 6) % 7;
    const cells: { day: number | null; items: CalendarScheduleItem[] }[] = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push({ day: null, items: [] });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const dayItems = filteredItems.filter((item) => {
        const parts = getJakartaDateParts(item.scheduled_at);
        return parts.year === year && parts.month === monthIndex + 1 && parts.day === day;
      });
      cells.push({ day, items: dayItems });
    }
    return cells;
  }, [year, monthIndex, filteredItems]);

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(year, monthIndex + delta, 1));
    setYear(next.getUTCFullYear());
    setMonthIndex(next.getUTCMonth());
  };

  const openScheduleModal = () => {
    const firstContent = library[0]?.id ?? '';
    const matchedIntegration = integrations.find(
      (i) => i.id === selectedPlatform && i.account_name,
    );
    setSelectedContentId(firstContent);
    setSelectedAccount(matchedIntegration?.account_name ?? `Akun ${platformLabel(selectedPlatform)}`);
    setModalOpen(true);
  };

  const handleSubmitSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || saving || !selectedContentId || !scheduledLocal) return;
    setSaving(true);
    try {
      await onCreateSchedule({
        content_id: selectedContentId,
        platform: selectedPlatform,
        account_name: selectedAccount.trim() || `Akun ${platformLabel(selectedPlatform)}`,
        scheduled_at: `${scheduledLocal}:00+07:00`,
        timezone: DEFAULT_TIMEZONE,
      });
      setModalOpen(false);
    } finally {
      setSaving(false);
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

        {/* Calendar Controls & Timezone Badge */}
        <section className="neu-raised space-y-4 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  aria-label="Bulan sebelumnya"
                  className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-primary"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  aria-label="Bulan berikutnya"
                  className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-primary"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <h2 className="text-base font-bold text-neu-primary">
                {MONTH_NAMES[monthIndex]} {year}
              </h2>
              <span
                data-testid="calendar-timezone-badge"
                className="neu-inset inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] font-medium text-neu-accent"
              >
                <Globe className="h-3.5 w-3.5" />
                {DEFAULT_TIMEZONE} (WIB · UTC+7)
              </span>
            </div>

            <button
              type="button"
              disabled={readOnly || library.length === 0}
              onClick={openScheduleModal}
              className="neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-neu-accent"
            >
              <Plus className="h-3.5 w-3.5" />
              Jadwalkan Konten
            </button>
          </div>

          {/* Per-Platform & Per-Account Filters */}
          <div className="flex flex-col gap-3 border-t neu-divider pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setPlatformFilter('all')}
                className={`neu-btn-sm rounded-lg px-2.5 py-1 text-xs font-medium ${
                  platformFilter === 'all' ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                }`}
              >
                Semua Platform
              </button>
              {PLATFORMS.map((platform) => (
                <button
                  key={platform}
                  type="button"
                  onClick={() => setPlatformFilter(platform)}
                  className={`neu-btn-sm inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${
                    platformFilter === platform ? 'neu-pressed text-neu-primary' : 'text-neu-secondary'
                  }`}
                >
                  <ServiceLogo id={platform} className="h-3.5 w-3.5" />
                  {platformLabel(platform)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="cf-calendar-account" className="text-xs text-neu-secondary">
                Akun:
              </label>
              <select
                id="cf-calendar-account"
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="neu-input rounded-lg px-2.5 py-1.5 text-xs"
              >
                <option value="all">Semua Akun ({accountOptions.length})</option>
                {accountOptions.map((acc) => (
                  <option key={acc} value={acc}>
                    {acc}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Desktop Monthly Grid */}
        <section className="neu-raised hidden overflow-hidden rounded-xl lg:block" aria-label="Grid kalender bulanan">
          <div className="grid grid-cols-7 border-b neu-divider bg-neu">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="px-3 py-2 text-center font-mono text-[11px] font-semibold uppercase tracking-wider text-neu-secondary"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {calendarCells.map((cell, idx) => (
              <div
                key={idx}
                className="min-h-[112px] border-b border-r neu-divider p-2 last:border-r-0"
              >
                {cell.day !== null && (
                  <>
                    <div className="mb-1.5 font-mono text-xs font-semibold text-neu-secondary">
                      {cell.day}
                    </div>
                    <div className="space-y-1.5">
                      {cell.items.map((item) => {
                        const time = getJakartaDateParts(item.scheduled_at).time;
                        const st = statusLabel(item.status);
                        return (
                          <div
                            key={item.id}
                            className="neu-inset rounded-lg p-1.5 text-[10px]"
                            title={`${item.content_title} (${item.account_name})`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="inline-flex items-center gap-1 font-mono font-semibold text-neu-primary">
                                <ServiceLogo id={item.platform} className="h-3 w-3" />
                                {time}
                              </span>
                              <span className={`${st.cls} rounded px-1 py-0.2 text-[9px] font-medium`}>
                                {st.text}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-medium text-neu-primary">
                              {item.content_title}
                            </div>
                            <div className="truncate text-neu-muted">{item.account_name}</div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Chronological Schedule List (Always visible on mobile & tablet, summary below grid on desktop) */}
        <section className="neu-raised space-y-3 rounded-xl p-4" aria-label="Daftar jadwal konten">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-neu-primary">
              <CalendarIcon className="h-4 w-4 text-neu-accent" />
              Daftar Jadwal Publikasi ({filteredItems.length})
            </h3>
            <span className="font-mono text-[11px] text-neu-muted">Timezone: {DEFAULT_TIMEZONE}</span>
          </div>

          {filteredItems.length === 0 ? (
            <div className="neu-inset rounded-xl px-4 py-8 text-center text-xs text-neu-secondary">
              Belum ada jadwal konten untuk filter platform/akun ini.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {filteredItems.map((item) => {
                const st = statusLabel(item.status);
                return (
                  <li
                    key={item.id}
                    className="neu-inset flex flex-col justify-between gap-2 rounded-xl px-3.5 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="neu-raised flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                        <ServiceLogo id={item.platform} className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-neu-primary">
                          {item.content_title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-neu-secondary">
                          <span>{platformLabel(item.platform)}</span>
                          <span>•</span>
                          <span>{item.account_name}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-neu-primary">
                        <Clock className="h-3.5 w-3.5 text-neu-muted" />
                        {formatJakartaDateTime(item.scheduled_at)}
                      </span>
                      <span className={`${st.cls} rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold`}>
                        {st.text}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Add Schedule Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="schedule-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
        >
          <div className="neu-raised w-full max-w-md rounded-2xl p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 id="schedule-modal-title" className="text-sm font-bold text-neu-primary">
                Jadwalkan Konten ({DEFAULT_TIMEZONE})
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Tutup dialog jadwal"
                className="neu-btn-sm flex h-8 w-8 items-center justify-center rounded-lg text-neu-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSchedule} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label htmlFor="cf-sched-content" className="mb-1 block font-medium text-neu-primary">
                  Pilih Konten dari Library
                </label>
                <select
                  id="cf-sched-content"
                  value={selectedContentId}
                  onChange={(e) => setSelectedContentId(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {library.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-sched-platform" className="mb-1 block font-medium text-neu-primary">
                  Platform Tujuan
                </label>
                <select
                  id="cf-sched-platform"
                  value={selectedPlatform}
                  onChange={(e) => {
                    const p = e.target.value as ContentPlatform;
                    setSelectedPlatform(p);
                    const matched = integrations.find((i) => i.id === p && i.account_name);
                    setSelectedAccount(matched?.account_name ?? `Akun ${platformLabel(p)}`);
                  }}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {platformLabel(p)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cf-sched-account" className="mb-1 block font-medium text-neu-primary">
                  Nama Akun
                </label>
                <input
                  id="cf-sched-account"
                  type="text"
                  required
                  value={selectedAccount}
                  onChange={(e) => setSelectedAccount(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label htmlFor="cf-sched-datetime" className="mb-1 block font-medium text-neu-primary">
                  Waktu Publikasi ({DEFAULT_TIMEZONE} / WIB)
                </label>
                <input
                  id="cf-sched-datetime"
                  type="datetime-local"
                  required
                  value={scheduledLocal}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                  className="neu-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="neu-btn-sm rounded-lg px-3.5 py-2 text-xs text-neu-secondary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="neu-btn-sm rounded-lg px-4 py-2 text-xs font-semibold text-neu-accent"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Jadwal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
