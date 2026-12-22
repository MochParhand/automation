import type {
  Agent,
  AvailableTool,
  ChatMessageTask,
  CreateAgentPayload,
  CreateDivisionPayload,
  CreateProviderPayload,
  Division,
  HealthResponse,
  LlmProvider,
  NotificationSettings,
  SendCommandPayload,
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
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

function authenticatedFetch(url: string, init?: RequestInit): Promise<Response> {
  const token = sessionStorage.getItem(sessionKey());
  return fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authenticatedFetch(`${apiBaseUrl}${path}`, init);

  if (res.status === 401 && sessionStorage.getItem(sessionKey())) {
    sessionStorage.removeItem(sessionKey());
    window.dispatchEvent(new Event('session-ended'));
  }

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      message = errBody.error || errBody.message || JSON.stringify(errBody);
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text;
    }
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export const api = {
  health: () => request<HealthResponse>('/health'),

  // Divisions
  getDivisions: () => request<Division[]>('/divisions'),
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
  getAgents: (divisionId?: string) => {
    const query = divisionId ? `?division_id=${encodeURIComponent(divisionId)}` : '';
    return request<Agent[]>(`/agents${query}`);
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
  getDivisionMessages: (divisionId: string) =>
    request<ChatMessageTask[]>(`/divisions/${divisionId}/messages`),
  sendCommand: (divisionId: string, payload: SendCommandPayload) =>
    request<ChatMessageTask>(`/divisions/${divisionId}/commands`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  performTaskAction: (taskId: string, payload: TaskActionPayload) =>
    request<unknown>(`/tasks/${taskId}/action`, {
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
  getTaskArtifacts: (taskId: string) =>
    request<TaskArtifact[]>(`/tasks/${encodeURIComponent(taskId)}/artifacts`),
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
  fetchArtifactBlob: async (downloadUrl: string): Promise<Blob> => {
    const res = await authenticatedFetch(api.resolveArtifactUrl(downloadUrl));
    if (!res.ok) throw new ApiError(res.status, `Gagal memuat file (HTTP ${res.status})`);
    return res.blob();
  },
};
