import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage, request, sessionKey, setApiBaseUrl } from '../src/lib/api';
import { mockApi } from '../src/lib/mockStore';
import { getPendingAction } from '../src/lib/tasks';

const base = 'http://127.0.0.1:3001/api/v1';
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  setApiBaseUrl(base);
});

describe('Respons HTTP', () => {
  it.each([
    ['{"error":"Data tidak valid","code":"BAD_INPUT"}', 400, 'Data tidak valid', 'BAD_INPUT'],
    ['{"message":"Format lama"}', 400, 'Format lama', undefined],
    ['Masukan tidak dapat diproses', 422, 'Masukan tidak dapat diproses', undefined],
    ['', 502, 'Permintaan gagal', undefined],
  ] as const)('membaca body %j sekali dan mempertahankan HTTP %s', async (body, status, message, code) => {
    const response = new Response(body, { status });
    const read = vi.spyOn(response, 'text');
    const json = vi.spyOn(response, 'json');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    try {
      await request('/uji');
      throw new Error('Request seharusnya gagal');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status, message, code });
      expect(errorMessage(error, 'Gagal')).toBe(`${message} (HTTP ${status})`);
    }
    expect(read).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
  });

  it('menerima respons 204 tanpa body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(request('/uji')).resolves.toBeUndefined();
  });

  it('mengirim Bearer untuk API asal dan menjaga sesi baru dari respons 401 yang terlambat', async () => {
    setApiBaseUrl(base);
    sessionStorage.setItem(sessionKey(), 'sesi-uji-lama');
    let finish!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetcher);
    const result = api.health();
    const init = (fetcher.mock.calls as unknown as [string, RequestInit][])[0][1];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sesi-uji-lama');
    sessionStorage.setItem(sessionKey(), 'sesi-uji-baru');
    finish(new Response('', { status: 401 }));
    await expect(result).rejects.toMatchObject({ status: 401 });
    expect(sessionStorage.getItem(sessionKey())).toBe('sesi-uji-baru');
  });
});

describe('Kontrak demo', () => {
  it('memisahkan respons Task dari Message dan mendeduplikasi replay semantik', async () => {
    vi.useFakeTimers();
    const key = '57681df6-6eb8-4ba8-a268-647a263d417e';
    const payload = { agent_id: 'agent-sre', instruction: 'Uji kontrak demo', input_payload: { b: 2, a: 1 } };
    const task = await mockApi.sendCommand('div-it', payload, key);
    const replay = await mockApi.sendCommand('div-it', { ...payload, input_payload: { a: 1, b: 2 } }, key);
    expect(task).toMatchObject({ id: replay.id, agent_id: 'agent-sre', status: 'queued' });
    expect(task).not.toHaveProperty('task_id');
    expect(task).not.toHaveProperty('logs');
    await expect(mockApi.sendCommand('div-it', { ...payload, instruction: 'Berbeda' }, key)).rejects.toMatchObject({
      status: 409, code: 'IDEMPOTENCY_CONFLICT',
    });
    await vi.advanceTimersByTimeAsync(600);
    const messages = (await mockApi.getDivisionMessages('div-it')).filter((message) => message.task_id === task.id);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ task_id: task.id, agent_name: 'KubeGuard', status: 'waiting_approval' });
    expect(messages[0]).not.toHaveProperty('id');
  });

  it('mengantrekan aksi demo setelah approve dan menyajikan hasil untuk keputusan terpisah', async () => {
    vi.useFakeTimers();
    const messages = await mockApi.getDivisionMessages('div-it');
    const pending = messages.find((message) => message.task_id === 'task-101')!;
    const proposal = getPendingAction(pending.output_result)!;
    await expect(mockApi.performTaskAction(pending.task_id, { action: 'approve' })).rejects.toMatchObject({
      status: 409, code: 'STALE_PROPOSAL',
    });
    const approved = await mockApi.performTaskAction(pending.task_id, { action: 'approve', proposal_id: proposal.proposal_id });
    expect(approved).toMatchObject({ id: pending.task_id, status: 'queued', output_result: null });
    expect(await mockApi.getDivisionMessages('div-it')).toHaveLength(messages.length);
    await vi.advanceTimersByTimeAsync(600);
    const result = (await mockApi.getDivisionMessages('div-it')).find((message) => message.task_id === pending.task_id)!;
    expect(result.status).toBe('waiting_approval');
    expect(getPendingAction(result.output_result)).toBeNull();
  });

  it('menyamakan alias webhook dan mask Settings tanpa menyimpan mask sebagai token baru', async () => {
    const syntheticToken = 'token-sintetis-abcd';
    const first = await mockApi.updateSettings({ notify_webhook_url: 'https://example.invalid/satu', telegram_bot_token: syntheticToken });
    expect(first).toMatchObject({
      has_telegram_bot_token: true, telegram_bot_token: '••••abcd', telegram_bot_token_masked: '••••abcd',
      notify_webhook_url: 'https://example.invalid/satu', notification_webhook_url: 'https://example.invalid/satu',
    });
    const second = await mockApi.updateSettings({ notification_webhook_url: 'https://example.invalid/dua', telegram_bot_token: '••••lama' });
    expect(second.notification_webhook_url).toBe(second.notify_webhook_url);
    expect(second.telegram_bot_token_masked).toBe(first.telegram_bot_token_masked);
    const cleared = await mockApi.updateSettings({ telegram_bot_token: null });
    expect(cleared).toMatchObject({ has_telegram_bot_token: false, telegram_bot_token: null, telegram_bot_token_masked: null });
  });
});
