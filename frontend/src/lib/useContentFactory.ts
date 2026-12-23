import { useCallback, useEffect, useRef, useState } from 'react';
import {
  contentFactoryService,
  createDisconnectedIntegrations,
} from './contentFactoryApi';
import { errorMessage } from './api';
import type {
  CalendarScheduleItem,
  ContentFactorySnapshot,
  ContentLibraryItem,
  CreateCalendarSchedulePayload,
  IntegrationProviderId,
  PipelineStageKey,
  ProductionJob,
  StudioProjectInput,
  UpdateLibraryItemPayload,
} from '../types/contentFactory';

function initialSnapshot(demoMode: boolean): ContentFactorySnapshot {
  return {
    source: {
      mode: demoMode ? 'demo' : 'live',
      live_backend_available: false,
      notice: null,
    },
    integrations: createDisconnectedIntegrations(),
    jobs: [],
    library: [],
    calendar: [],
  };
}

export function useContentFactory(
  enabled: boolean,
  demoMode: boolean,
  sourceKey: string,
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void,
) {
  const [snapshot, setSnapshot] = useState<ContentFactorySnapshot>(() =>
    initialSnapshot(demoMode),
  );
  const [loading, setLoading] = useState(false);
  const reqSeq = useRef(0);

  const refresh = useCallback(async () => {
    const req = ++reqSeq.current;
    setLoading(true);
    try {
      const next = await contentFactoryService.loadSnapshot(demoMode);
      if (reqSeq.current === req) {
        setSnapshot(next);
      }
    } finally {
      if (reqSeq.current === req) {
        setLoading(false);
      }
    }
  }, [demoMode]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    return () => {
      reqSeq.current++;
    };
  }, [enabled, refresh, sourceKey]);

  const startOAuth = useCallback(
    async (providerId: IntegrationProviderId, reconnect = false) => {
      const result = await contentFactoryService.startOAuth(demoMode, providerId, reconnect);
      if ('authorization_url' in result) {
        if (!result.authorization_url.startsWith('https://') && !result.authorization_url.startsWith('http://')) {
          throw new Error('URL otorisasi OAuth dari server tidak valid.');
        }
        onToast('Mengarahkan ke halaman otorisasi OAuth resmi...', 'info');
        window.location.assign(result.authorization_url);
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        integrations: prev.integrations.map((item) => (item.id === providerId ? result : item)),
      }));
      onToast(
        `${result.name} ${reconnect ? 'berhasil dihubungkan ulang' : 'berhasil dihubungkan'} (Mode Demo)`,
        'success',
      );
    },
    [demoMode, onToast],
  );

  const connectApiKey = useCallback(
    async (
      providerId: IntegrationProviderId,
      apiKey: string,
      accountLabel: string,
      reconnect = false,
    ) => {
      const updated = await contentFactoryService.connectApiKey(demoMode, providerId, {
        api_key: apiKey,
        account_label: accountLabel,
        reconnect,
      });
      setSnapshot((prev) => ({
        ...prev,
        integrations: prev.integrations.map((item) => (item.id === providerId ? updated : item)),
      }));
      onToast(
        `${updated.name} berhasil dihubungkan${demoMode ? ' (Mode Demo)' : ''}`,
        'success',
      );
    },
    [demoMode, onToast],
  );

  const testConnection = useCallback(
    async (providerId: IntegrationProviderId) => {
      try {
        const { integration, result } = await contentFactoryService.testConnection(
          demoMode,
          providerId,
        );
        setSnapshot((prev) => ({
          ...prev,
          integrations: prev.integrations.map((item) =>
            item.id === providerId ? integration : item,
          ),
        }));
        onToast(result.message, result.ok ? 'success' : 'error');
      } catch (err) {
        const msg = errorMessage(err, 'Uji koneksi gagal. Pastikan backend Content Factory aktif.');
        setSnapshot((prev) => ({
          ...prev,
          integrations: prev.integrations.map((item) =>
            item.id === providerId ? { ...item, error_message: msg } : item,
          ),
        }));
        onToast(msg, 'error');
      }
    },
    [demoMode, onToast],
  );

  const disconnect = useCallback(
    async (providerId: IntegrationProviderId) => {
      try {
        const updated = await contentFactoryService.disconnectIntegration(demoMode, providerId);
        setSnapshot((prev) => ({
          ...prev,
          integrations: prev.integrations.map((item) => (item.id === providerId ? updated : item)),
        }));
        onToast(`Koneksi ${updated.name} diputuskan`, 'info');
      } catch (err) {
        onToast(errorMessage(err, 'Gagal memutuskan integrasi'), 'error');
      }
    },
    [demoMode, onToast],
  );

  const createProject = useCallback(
    async (input: StudioProjectInput) => {
      const created = await contentFactoryService.createStudioProject(demoMode, input);
      setSnapshot((prev) => ({
        ...prev,
        jobs: [created.job, ...prev.jobs],
        library: created.libraryItem ? [created.libraryItem, ...prev.library] : prev.library,
        calendar: created.calendarItems
          ? [...created.calendarItems, ...prev.calendar]
          : prev.calendar,
      }));
      onToast(`Project "${input.project_name}" masuk antrean produksi`, 'success');
    },
    [demoMode, onToast],
  );

  const controlStage = useCallback(
    async (jobId: string, stageKey: PipelineStageKey, action: 'retry' | 'cancel') => {
      try {
        const updated: ProductionJob = await contentFactoryService.controlStage(
          demoMode,
          jobId,
          stageKey,
          action,
        );
        setSnapshot((prev) => ({
          ...prev,
          jobs: prev.jobs.map((j) => (j.id === jobId ? updated : j)),
        }));
        onToast(
          action === 'retry' ? 'Tahap dijalankan ulang' : 'Tahap produksi dibatalkan',
          action === 'retry' ? 'success' : 'info',
        );
      } catch (err) {
        onToast(errorMessage(err, 'Gagal memperbarui tahap produksi'), 'error');
      }
    },
    [demoMode, onToast],
  );

  const updateLibraryItem = useCallback(
    async (itemId: string, payload: UpdateLibraryItemPayload) => {
      try {
        const updated: ContentLibraryItem = await contentFactoryService.updateLibraryItem(
          demoMode,
          itemId,
          payload,
        );
        setSnapshot((prev) => ({
          ...prev,
          library: prev.library.map((item) => (item.id === itemId ? updated : item)),
          calendar: prev.calendar.map((cal) =>
            cal.content_id === itemId ? { ...cal, content_title: updated.title } : cal,
          ),
        }));
        onToast('Perubahan konten tersimpan', 'success');
      } catch (err) {
        onToast(errorMessage(err, 'Gagal menyimpan perubahan konten'), 'error');
      }
    },
    [demoMode, onToast],
  );

  const decideLibraryItem = useCallback(
    async (itemId: string, decision: 'approve' | 'reject', note?: string) => {
      try {
        const updated: ContentLibraryItem = await contentFactoryService.decideLibraryItem(
          demoMode,
          itemId,
          decision,
          note,
        );
        setSnapshot((prev) => ({
          ...prev,
          library: prev.library.map((item) => (item.id === itemId ? updated : item)),
          calendar: prev.calendar.map((cal) =>
            cal.content_id === itemId
              ? { ...cal, status: decision === 'approve' ? 'scheduled' : 'failed' }
              : cal,
          ),
        }));
        onToast(
          decision === 'approve' ? 'Konten disetujui untuk publikasi' : 'Konten ditolak',
          decision === 'approve' ? 'success' : 'info',
        );
      } catch (err) {
        onToast(errorMessage(err, 'Gagal menyimpan keputusan konten'), 'error');
      }
    },
    [demoMode, onToast],
  );

  const createSchedule = useCallback(
    async (payload: CreateCalendarSchedulePayload) => {
      try {
        const created: CalendarScheduleItem = await contentFactoryService.createCalendarSchedule(
          demoMode,
          payload,
        );
        setSnapshot((prev) => ({
          ...prev,
          calendar: [created, ...prev.calendar],
        }));
        onToast('Jadwal publikasi ditambahkan (Asia/Jakarta)', 'success');
      } catch (err) {
        onToast(errorMessage(err, 'Gagal menambahkan jadwal publikasi'), 'error');
      }
    },
    [demoMode, onToast],
  );

  return {
    snapshot,
    loading,
    refresh,
    startOAuth,
    connectApiKey,
    testConnection,
    disconnect,
    createProject,
    controlStage,
    updateLibraryItem,
    decideLibraryItem,
    createSchedule,
  };
}
