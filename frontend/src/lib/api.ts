import type {
  Agent,
  AvailableTool,
  Message,
  CreateAgentPayload,
  CreateDivisionPayload,
  CreateProviderPayload,
  Division,
  HealthResponse,
  LlmProvider,
  NotificationSettings,
  SendCommandPayload,
  Task,
  TaskActionPayload,
  TaskArtifact,
  TestLlmPayload,
  TestLlmResponse,
  UpdateAgentPayload,
  UpdateProviderPayload,
  UpdateSettingsPayload,
  UsageSummary,
} from '../types/api';

const DEFAULT_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001/api/v1';

let apiBaseUrl = localStorage.getItem('acc_api_base_url') || DEFAULT_BASE_URL;

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  apiBaseUrl = url.replace(/\/+$/, '');
  localStorage.setItem('acc_api_base_url', apiBaseUrl);
}

export function sessionKey(): string {
  return `acc_session_${apiBaseUrl}`;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function authenticatedFetch(url: string, init?: RequestInit): Promise<Response> {
  const token = sessionStorage.getItem(sessionKey());
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set('Content-Type', 'application/json');
  if (token && new URL(url, window.location.href).origin === new URL(apiBaseUrl, window.location.href).origin) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(url, { ...init, headers });
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const key = sessionKey();
  const token = sessionStorage.getItem(key);
  const timeout = AbortSignal.timeout(15_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let res: Response;
  let text: string;
  try {
    res = await authenticatedFetch(`${apiBaseUrl}${path}`, { ...init, signal });
    text = await res.text();
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    if (timeout.aborted) throw new Error('Waktu tunggu server habis. Coba lagi.', { cause: error });
    throw new Error('Server tidak dapat dijangkau. Periksa koneksi dan coba lagi.', { cause: error });
  }

  if (res.status === 401 && token && key === sessionKey() && sessionStorage.getItem(key) === token) {
    sessionStorage.removeItem(key);
    window.dispatchEvent(new Event('session-ended'));
  }

  if (res.ok) {
    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new Error('Respons server tidak valid. Coba lagi.', { cause: error });
    }
  }

  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Error teks dan respons kosong memakai fallback di bawah.
  }
  const fields = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const detail = [fields.error, fields.message, body].find(
    (value): value is string => typeof value === 'string' && Boolean(value.trim()),
  );
  const code = typeof fields.code === 'string' ? fields.code : undefined;
  throw new ApiError(res.status, detail?.trim() || 'Permintaan gagal', code);
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return `${error.message} (HTTP ${error.status})`;
  return error instanceof Error ? error.message : fallback;
}

export const api = {
  health: () => request<HealthResponse>('/health'),

  // Divisions
  getDivisions: (signal?: AbortSignal) => request<Division[]>('/divisions', { signal }),
  createDivision: (payload: CreateDivisionPayload) =>
    request<Division>('/divisions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Providers
  getProviders: () => request<LlmProvider[]>('/providers'),
  createProvider: (payload: CreateProviderPayload) =>
    request<LlmProvider>('/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProvider: (id: string, payload: UpdateProviderPayload) =>
    request<LlmProvider>(`/providers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    request<void>(`/providers/${id}`, {
      method: 'DELETE',
    }),
  testLlm: (payload: TestLlmPayload) =>
    request<TestLlmResponse>('/test-llm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Agents
  getAgents: (divisionId?: string, signal?: AbortSignal) => {
    const query = divisionId ? `?division_id=${encodeURIComponent(divisionId)}` : '';
    return request<Agent[]>(`/agents${query}`, { signal });
  },
  createAgent: (payload: CreateAgentPayload) =>
    request<Agent>('/agents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAgent: (id: string, payload: UpdateAgentPayload) =>
    request<Agent>(`/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Messages / Commands / Actions
  getDivisionMessages: (divisionId: string, signal?: AbortSignal) =>
    request<Message[]>(`/divisions/${divisionId}/messages`, { signal }),
  sendCommand: (divisionId: string, payload: SendCommandPayload, idempotencyKey: string) =>
    request<Task>(`/divisions/${divisionId}/commands`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    }),
  performTaskAction: (taskId: string, payload: TaskActionPayload) =>
    request<Task>(`/tasks/${taskId}/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Usage / FinOps
  getUsageSummary: () => request<UsageSummary>('/usage/summary'),

  // Tools
  getTools: async (): Promise<AvailableTool[]> => {
    const raw = await request<Array<string | { name: string; description?: string }>>('/tools');
    return raw.map((item) =>
      typeof item === 'string'
        ? { name: item, description: '' }
        : { name: item.name, description: item.description ?? '' },
    );
  },

  // Notification Settings
  getSettings: () => request<NotificationSettings>('/settings'),
  updateSettings: (payload: UpdateSettingsPayload) =>
    request<NotificationSettings>('/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Task Artifacts (Phase 3)
  getTaskArtifacts: (taskId: string, signal?: AbortSignal) =>
    request<TaskArtifact[]>(`/tasks/${encodeURIComponent(taskId)}/artifacts`, { signal }),
  resolveArtifactUrl: (downloadUrl: string): string => {
    if (
      /^https?:\/\//i.test(downloadUrl) ||
      downloadUrl.startsWith('data:') ||
      downloadUrl.startsWith('blob:')
    ) {
      return downloadUrl;
    }
    const origin = apiBaseUrl.replace(/\/api\/v1\/?$/, '');
    if (downloadUrl.startsWith('/')) {
      return `${origin}${downloadUrl}`;
    }
    return `${apiBaseUrl}/${downloadUrl}`;
  },
  fetchArtifactText: async (downloadUrl: string): Promise<string> => {
    const url = api.resolveArtifactUrl(downloadUrl);
    const res = await authenticatedFetch(url);
    if (!res.ok) throw new ApiError(res.status, `Gagal memuat file (HTTP ${res.status})`);
    return res.text();
  },
  fetchArtifactBlob: async (downloadUrl: string, signal?: AbortSignal): Promise<Blob> => {
    const res = await authenticatedFetch(api.resolveArtifactUrl(downloadUrl), { signal });
    if (!res.ok) throw new ApiError(res.status, `Gagal memuat file (HTTP ${res.status})`);
    return res.blob();
  },
};
