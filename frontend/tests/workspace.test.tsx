import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { setApiBaseUrl } from '../src/lib/api';
import { taskToMessage } from '../src/lib/tasks';
import type { Agent, AuthUser, Message, PendingAction, Task } from '../src/types/api';

configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 10_000 });

const base = 'http://127.0.0.1:3001/api/v1';
const division = { id: 'div-1', name: 'Riset', monthly_budget_usd: 0, is_active: true, created_at: '2026-12-22T00:00:00Z' };
const otherDivision = { ...division, id: 'div-2', name: 'Operasi' };
const agent: Agent = {
  id: 'agent-1', division_id: division.id, name: 'Sinta', role: 'Analis',
  system_prompt: 'Simulasi', primary_provider_id: 'provider-1', fallback_provider_id: null,
  next_agent_id: null, allowed_tools: [], schedule_cron: null, is_active: true, created_at: division.created_at,
};
const member: AuthUser = { id: 'member-1', email: 'member@example.invalid', role: 'member', active: true };
const task: Task = {
  id: 'task-response-1', division_id: division.id, agent_id: agent.id, parent_task_id: null,
  instruction: 'Susun laporan', input_payload: {}, output_result: null, feedback: null, status: 'queued',
  created_at: division.created_at, updated_at: division.created_at,
};
const proposal: PendingAction = {
  proposal_id: '902ab0a2-eabe-42b8-bce1-aa170fe68492', version: 3,
  tool: 'webhook_post', target_label: 'Tujuan sintetis', summary: 'Kirim ringkasan uji',
};
const awaiting = (pending: PendingAction = proposal): Message => taskToMessage({
  ...task, status: 'waiting_approval', output_result: { summary: 'Laporan siap', pending_action: pending },
}, agent.name);
const user = (role: AuthUser['role'] = 'member') => ({ ...member, role });
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

type Handler = (url: URL, options: RequestInit) => Response | Promise<Response> | undefined;
const commandPath = `/api/v1/divisions/${division.id}/commands`;
const messagePath = `/api/v1/divisions/${division.id}/messages`;
const actionPath = `/api/v1/tasks/${task.id}/action`;

function useServer(handler: Handler = () => undefined) {
  const calls = vi.fn(async (url: string, options: RequestInit = {}) => {
    const target = new URL(url);
    const handled = handler(target, options);
    if (handled) return handled;
    if (options.method && options.method !== 'GET') throw new Error(`Request uji tak terduga: ${options.method} ${target.pathname}`);
    if (target.pathname === '/api/v1/health') return json({ status: 'ok', db: 'connected' });
    if (target.pathname === '/api/v1/divisions') return json([division, otherDivision]);
    if (target.pathname === '/api/v1/usage/summary') {
      return json({ today_cost_usd: 0, month_cost_usd: 0, total_tokens: 0, by_division: [] });
    }
    if (target.pathname === '/api/v1/agents') {
      return json(target.searchParams.get('division_id') === otherDivision.id
        ? [{ ...agent, id: 'agent-2', division_id: otherDivision.id, name: 'Maya' }] : [agent]);
    }
    return json([]);
  });
  vi.stubGlobal('fetch', calls);
  return calls;
}

function requests(calls: ReturnType<typeof useServer>, path: string, method?: string) {
  return calls.mock.calls
    .filter(([url, init]) => new URL(url).pathname === path && (!method || init?.method === method))
    .map(([, init]) => init ?? {});
}

async function ready() {
  await screen.findByPlaceholderText('Tulis perintah untuk @Sinta...');
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Perintah', exact: true });
}

function send() {
  fireEvent.click(screen.getByRole('button', { name: 'Kirim perintah', exact: true }));
}

beforeEach(() => {
  setApiBaseUrl(base);
  sessionStorage.clear();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Perintah', () => {
  it('mengunci dua submit pada giliran yang sama dan mengirim UUID v4', async () => {
    const response = deferred<Response>();
    const calls = useServer((url) => url.pathname === commandPath ? response.promise : undefined);
    render(<App user={user()} />);
    const input = await ready();
    fireEvent.change(input, { target: { value: task.instruction } });
    act(() => {
      fireEvent.submit(input.closest('form')!);
      fireEvent.submit(input.closest('form')!);
    });
    const [request] = requests(calls, commandPath, 'POST');
    expect(requests(calls, commandPath, 'POST')).toHaveLength(1);
    expect(new Headers(request.headers).get('Idempotency-Key')).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4})-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    await act(async () => response.resolve(json(task)));
    expect(input.value).toBe('');
    expect(screen.getByText('Perintah diterima')).toBeTruthy();
  });

  it('memulihkan draf dan key setelah koneksi hilang dan UI dibuka kembali', async () => {
    let attempt = 0;
    const calls = useServer((url) => {
      if (url.pathname !== commandPath) return;
      if (++attempt === 1) return Promise.reject(new TypeError('network'));
      return json(task);
    });
    const app = render(<App user={user()} />);
    const input = await ready();
    fireEvent.change(input, { target: { value: task.instruction } });
    fireEvent.click(screen.getByRole('button', { name: 'Data tambahan' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Data tambahan JSON' }), { target: { value: '{"b":2,"a":1}' } });
    send();
    await screen.findByText(/Server tidak dapat dijangkau/);
    expect(input.value).toBe(task.instruction);
    app.unmount();

    render(<App user={user()} />);
    expect((await ready()).value).toBe(task.instruction);
    const data = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Data tambahan JSON' });
    expect(data.value).toBe('{"b":2,"a":1}');
    fireEvent.change(data, { target: { value: '{ "a":1, "b":2 }' } });
    send();
    await screen.findByText('Perintah diterima');
    const sent = requests(calls, commandPath, 'POST');
    expect(sent).toHaveLength(2);
    expect(new Headers(sent[1].headers).get('Idempotency-Key')).toBe(new Headers(sent[0].headers).get('Idempotency-Key'));
    expect(JSON.parse(String(sent[1].body)).input_payload).toEqual({ a: 1, b: 2 });
  });

  it('mempertahankan task diterima saat refresh gagal dan hanya mengulang GET', async () => {
    let accepted = false;
    let refreshFails = true;
    const calls = useServer((url) => {
      if (url.pathname === commandPath) {
        accepted = true;
        return json(task);
      }
      if (url.pathname === messagePath && accepted) {
        return refreshFails ? json({ error: 'Umpan sementara tidak tersedia' }, 503)
          : json([taskToMessage(task, agent.name)]);
      }
    });
    render(<App user={user()} />);
    const input = await ready();
    fireEvent.change(input, { target: { value: task.instruction } });
    send();
    expect((await screen.findByRole('alert')).textContent).toContain('Gagal menyegarkan percakapan');
    expect(screen.getByRole('article', { name: `Tugas ${task.id}` })).toBeTruthy();
    expect(input.value).toBe('');
    refreshFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Segarkan percakapan' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(requests(calls, commandPath, 'POST')).toHaveLength(1);
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('menahan konflik idempotensi sampai payload berubah dan memakai key baru', async () => {
    let attempt = 0;
    const calls = useServer((url) => url.pathname === commandPath
      ? ++attempt === 1 ? json({ error: 'Konflik', code: 'IDEMPOTENCY_CONFLICT' }, 409) : json(task)
      : undefined);
    render(<App user={user()} />);
    const input = await ready();
    fireEvent.change(input, { target: { value: task.instruction } });
    send();
    await screen.findByText(/Kunci pengiriman bentrok/);
    send();
    expect(requests(calls, commandPath, 'POST')).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'Susun laporan baru' } });
    send();
    await screen.findByText('Perintah diterima');
    const [first, second] = requests(calls, commandPath, 'POST');
    expect(new Headers(first.headers).get('Idempotency-Key')).not.toBe(new Headers(second.headers).get('Idempotency-Key'));
  });

  it('mempertahankan perintah dan payload bila data tambahan berupa array', async () => {
    const calls = useServer();
    render(<App user={user()} />);
    const input = await ready();
    fireEvent.change(input, { target: { value: task.instruction } });
    fireEvent.click(screen.getByRole('button', { name: 'Data tambahan' }));
    const data = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Data tambahan JSON' });
    fireEvent.change(data, { target: { value: '[]' } });
    send();
    expect(screen.getByRole('alert').textContent).toContain('objek JSON');
    expect(input.value).toBe(task.instruction);
    expect(data.value).toBe('[]');
    expect(requests(calls, commandPath, 'POST')).toHaveLength(0);
  });
});

describe('Keputusan tugas', () => {
  it.each([
    ['Setujui', 'approve', 'queued'],
    ['Tolak', 'reject', 'rejected'],
    ['Revisi', 'revise', 'queued'],
  ] as const)('mengirim ID proposal yang terlihat ketika memilih %s', async (label, action, status) => {
    let saved = false;
    const update: Task = { ...task, status, feedback: action === 'revise' ? 'Perbaiki judul' : null };
    const calls = useServer((url) => {
      if (url.pathname === messagePath) return json([saved ? taskToMessage(update, agent.name) : awaiting()]);
      if (url.pathname === actionPath) {
        saved = true;
        return json(update);
      }
    });
    render(<App user={user()} />);
    expect(await screen.findByText(/Proposal aksi · Versi 3/)).toBeTruthy();
    for (const value of [proposal.tool, proposal.target_label, proposal.summary, proposal.proposal_id]) {
      expect(screen.getByText(value)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: label }));
    if (action === 'revise') {
      fireEvent.change(screen.getByRole('textbox', { name: 'Catatan revisi' }), { target: { value: 'Perbaiki judul' } });
      fireEvent.click(screen.getByRole('button', { name: 'Kirim Ulang' }));
    }
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Setujui' })).toBeNull());
    const [request] = requests(calls, actionPath, 'POST');
    expect(JSON.parse(String(request.body))).toEqual({
      action, proposal_id: proposal.proposal_id, ...(action === 'revise' ? { feedback: 'Perbaiki judul' } : {}),
    });
  });

  it.each(['STALE_PROPOSAL', 'TASK_STATE_CONFLICT', undefined])(
    'menyegarkan konflik HTTP 409 (%s) dan menunggu keputusan eksplisit untuk versi baru',
    async (code) => {
      const newer = { ...proposal, version: 4, proposal_id: 'bc0e1474-80a2-4efb-a494-2c627a65a659' };
      let attempts = 0;
      const calls = useServer((url) => {
        if (url.pathname === messagePath) return json(attempts > 1 ? [] : [awaiting(attempts ? newer : proposal)]);
        if (url.pathname === actionPath) return ++attempts === 1
          ? json({ error: 'Keputusan bentrok', code }, 409) : json({ ...task, status: 'queued' });
      });
      render(<App user={user()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Setujui' }));
      await screen.findByText(/Proposal aksi · Versi 4/);
      expect(screen.getByRole('alert').textContent).toContain('HTTP 409');
      expect(requests(calls, actionPath, 'POST')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Setujui' }));
      await screen.findByText('Aksi disetujui dan masuk antrean');
      const sent = requests(calls, actionPath, 'POST');
      expect(sent.map(({ body }) => JSON.parse(String(body)).proposal_id)).toEqual([proposal.proposal_id, newer.proposal_id]);
    },
  );

  it('mengunci tiap tugas sendiri dan menyimpan catatan ketika revisi gagal', async () => {
    const response = deferred<Response>();
    const second = { ...awaiting(), task_id: 'task-other' };
    const calls = useServer((url) => {
      if (url.pathname === messagePath) return json([awaiting(), second]);
      if (url.pathname === actionPath) return response.promise;
      if (url.pathname === '/api/v1/tasks/task-other/action') return json({ ...task, id: 'task-other', status: 'rejected' });
    });
    render(<App user={user()} />);
    const first = within(await screen.findByRole('article', { name: `Tugas ${task.id}` }));
    const other = within(screen.getByRole('article', { name: 'Tugas task-other' }));
    fireEvent.click(first.getByRole('button', { name: 'Revisi' }));
    fireEvent.change(first.getByRole('textbox', { name: 'Catatan revisi' }), { target: { value: 'Simpan catatan ini' } });
    fireEvent.click(first.getByRole('button', { name: 'Kirim Ulang' }));
    fireEvent.click(other.getByRole('button', { name: 'Tolak' }));
    expect(requests(calls, '/api/v1/tasks/task-other/action', 'POST')).toHaveLength(1);
    await act(async () => response.resolve(json({ error: 'Coba lagi nanti' }, 503)));
    expect(first.getByRole<HTMLTextAreaElement>('textbox', { name: 'Catatan revisi' }).value).toBe('Simpan catatan ini');
    expect(first.getByRole('alert').textContent).toContain('HTTP 503');
  });

  it('mengunci klik persetujuan hasil biasa dan mengirim tanpa proposal_id', async () => {
    const response = deferred<Response>();
    const result = { ...task, status: 'waiting_approval' as const, output_result: { summary: 'Hasil siap' } };
    const calls = useServer((url) => {
      if (url.pathname === messagePath) return json([taskToMessage(result, agent.name)]);
      if (url.pathname === actionPath) return response.promise;
    });
    render(<App user={user()} />);
    const approve = await screen.findByRole('button', { name: 'Setujui' });
    act(() => {
      fireEvent.click(approve);
      fireEvent.click(approve);
    });
    const sent = requests(calls, actionPath, 'POST');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0].body))).toEqual({ action: 'approve' });
    await act(async () => response.resolve(json({ ...result, status: 'approved' })));
    expect(await screen.findByText('Hasil tugas disetujui')).toBeTruthy();
  });
});

describe('Hak akses dan Settings', () => {
  it.each(['viewer', 'member'] as const)('menyesuaikan kontrol untuk %s tanpa mengambil data admin', async (role) => {
    const calls = useServer((url) => url.pathname === messagePath ? json([awaiting()]) : undefined);
    render(<App user={user(role)} />);
    await screen.findByText(/Proposal aksi · Versi 3/);
    expect(screen.queryByRole('button', { name: 'Pengaturan Notifikasi HP' })).toBeNull();
    expect(requests(calls, '/api/v1/providers')).toHaveLength(0);
    expect(Boolean(screen.queryByRole('textbox', { name: 'Perintah', exact: true }))).toBe(role === 'member');
    expect(Boolean(screen.queryByRole('button', { name: 'Setujui' }))).toBe(role === 'member');
  });

  it('membaca alias Settings, menahan mask, dan hanya mengirim perubahan eksplisit', async () => {
    const settings = {
      telegram_bot_token: '••••demo', telegram_bot_token_masked: '••••demo', has_telegram_bot_token: true,
      telegram_chat_id: '1001', notify_webhook_url: 'https://example.invalid/notify',
      notification_webhook_url: null,
    };
    const calls = useServer((url, options) => url.pathname === '/api/v1/settings'
      ? json(options.method === 'PUT' ? { ...settings, ...JSON.parse(String(options.body)) } : settings) : undefined);
    render(<App user={user('admin')} />);
    await ready();
    const operator = userEvent.setup();
    await operator.click(screen.getByRole('button', { name: 'Pengaturan Notifikasi HP' }));
    const modal = within(await screen.findByRole('dialog', { name: 'Pengaturan Notifikasi HP' }));
    const webhook = await modal.findByLabelText<HTMLInputElement>(/Webhook URL Alternatif/);
    expect(webhook.value).toBe('https://example.invalid/notify');
    const token = modal.getByLabelText<HTMLInputElement>('Telegram Bot Token');
    expect(token.value).toBe('');
    fireEvent.change(token, { target: { value: '••••demo' } });
    await operator.click(modal.getByRole('button', { name: 'Simpan Pengaturan' }));
    expect(modal.getByRole('alert')).toBeTruthy();
    expect(requests(calls, '/api/v1/settings', 'PUT')).toHaveLength(0);
    fireEvent.change(token, { target: { value: '' } });
    fireEvent.change(modal.getByLabelText('Telegram Chat ID'), { target: { value: '2026' } });
    await operator.click(modal.getByRole('button', { name: 'Simpan Pengaturan' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(String(requests(calls, '/api/v1/settings', 'PUT')[0].body))).toEqual({ telegram_chat_id: '2026' });
    await operator.click(screen.getByRole('button', { name: 'Pengaturan Notifikasi HP' }));
    await operator.click(await screen.findByRole('checkbox', { name: 'Hapus token tersimpan' }));
    await operator.click(screen.getByRole('button', { name: 'Simpan Pengaturan' }));
    expect(JSON.parse(String(requests(calls, '/api/v1/settings', 'PUT')[1].body))).toEqual({ telegram_bot_token: null });
  });

  it('meminta ulang Settings yang gagal dimuat dan mempertahankan perubahan saat PUT gagal', async () => {
    let reads = 0;
    const settings = { telegram_bot_token: null, telegram_bot_token_masked: null, has_telegram_bot_token: false,
      telegram_chat_id: '1', notify_webhook_url: null, notification_webhook_url: null };
    const calls = useServer((url, options) => {
      if (url.pathname !== '/api/v1/settings') return;
      if (options.method === 'PUT') return json({ error: 'Gagal menyimpan' }, 422);
      return ++reads === 1 ? json({ error: 'Settings belum tersedia' }, 503) : json(settings);
    });
    render(<App user={user('admin')} />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan Notifikasi HP' }));
    const modal = within(await screen.findByRole('dialog'));
    fireEvent.click(await modal.findByRole('button', { name: 'Coba muat lagi' }));
    const chatId = await modal.findByLabelText<HTMLInputElement>('Telegram Chat ID');
    expect(chatId.value).toBe('1');
    fireEvent.change(chatId, { target: { value: '123' } });
    fireEvent.click(modal.getByRole('button', { name: 'Simpan Pengaturan' }));
    expect((await modal.findByRole('alert')).textContent).toContain('HTTP 422');
    expect(chatId.value).toBe('123');
    expect(requests(calls, '/api/v1/settings', 'PUT')).toHaveLength(1);
  });
});

describe('Polling', () => {
  it('mengambil artefak terminal sekali sepanjang tiga polling dan memuat ulang setelah revisi', async () => {
    vi.useFakeTimers();
    const artifactPath = `/api/v1/tasks/${task.id}/artifacts`;
    let current = awaiting();
    const calls = useServer((url) => url.pathname === messagePath ? json([current]) : undefined);
    render(<App user={user()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(requests(calls, artifactPath)).toHaveLength(1);
    for (let index = 0; index < 3; index++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    }
    expect(requests(calls, messagePath)).toHaveLength(4);
    expect(requests(calls, artifactPath)).toHaveLength(1);
    current = { ...current, status: 'queued', output_result: null };
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    current = awaiting({ ...proposal, proposal_id: 'proposal-new', version: 4 });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(requests(calls, artifactPath)).toHaveLength(2);
    expect(screen.getByText(/Proposal aksi · Versi 4/)).toBeTruthy();
  });

  it('mengabaikan respons percakapan lama setelah divisi dan sumber berubah', async () => {
    const old = deferred<Response>();
    const otherPath = `/api/v1/divisions/${otherDivision.id}/messages`;
    const calls = useServer((url) => {
      if (url.host === '127.0.0.1:3002' && url.pathname === messagePath) {
        return json([{ ...awaiting(), task_id: 'endpoint-new', instruction: 'Data API baru' }]);
      }
      if (url.pathname === messagePath) return old.promise;
      if (url.pathname === otherPath) return json([{ ...awaiting(), task_id: 'division-new', instruction: 'Data divisi baru' }]);
    });
    const app = render(<App user={user()} />);
    await waitFor(() => expect(requests(calls, messagePath)).toHaveLength(1));
    fireEvent.click(await screen.findByText('Operasi', { exact: true }));
    expect((await screen.findByRole('article', { name: 'Tugas division-new' })).textContent).toContain('Data divisi baru');
    setApiBaseUrl('http://127.0.0.1:3002/api/v1');
    app.rerender(<App user={user()} />);
    await screen.findByRole('article', { name: 'Tugas endpoint-new' });
    await act(async () => old.resolve(json([{ ...awaiting(), instruction: 'Data respons lama' }])));
    expect(screen.queryByText('Data respons lama')).toBeNull();
    expect(screen.queryByText('Data divisi baru')).toBeNull();
    expect(screen.getByRole('article', { name: 'Tugas endpoint-new' }).textContent).toContain('Data API baru');
  });

  it('mengabaikan respons Live yang tiba setelah beralih ke Demo', async () => {
    const live = deferred<Response>();
    const calls = useServer((url) => url.pathname === messagePath ? live.promise : undefined);
    render(<App user={user()} />);
    await waitFor(() => expect(requests(calls, messagePath)).toHaveLength(1));
    fireEvent.click(screen.getByTitle('Aktifkan atau matikan Mode Demo'));
    await screen.findByText('Kirim ringkasan analisis koneksi PostgreSQL.');
    await act(async () => live.resolve(json([{ ...awaiting(), instruction: 'Tugas live dari sumber lama' }])));
    expect(screen.queryByText('Tugas live dari sumber lama')).toBeNull();
    expect(screen.getByText('Kirim ringkasan analisis koneksi PostgreSQL.')).toBeTruthy();
  });
});
