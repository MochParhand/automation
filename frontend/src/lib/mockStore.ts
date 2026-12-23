import type {
  Agent,
  AvailableTool,
  Message,
  CreateAgentPayload,
  CreateDivisionPayload,
  CreateProviderPayload,
  Division,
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
import { ApiError } from './api';
import { commandFingerprint, getPendingAction, newTaskKey } from './tasks';

export const DEFAULT_TOOLS: AvailableTool[] = [
  {
    name: 'web_search',
    description: 'Cari data terbaru di internet',
  },
  {
    name: 'http_get_summary',
    description: 'Baca & rangkum isi halaman web',
  },
  {
    name: 'webhook_post',
    description: 'Kirim data ke n8n / Make / Webhook luar',
  },
  {
    name: 'workspace_write_file',
    description: 'Tulis & buat file kode proyek di folder sandbox',
  },
  {
    name: 'workspace_run_command',
    description: 'Jalankan build, test, atau FFmpeg di folder sandbox',
  },
  {
    name: 'render_short_video',
    description: 'Render video pendek .mp4 otomatis via FFmpeg',
  },
  {
    name: 'youtube_upload',
    description: 'Auto-upload video hasil render ke YouTube',
  },
];

const mockArtifactsByTask: Record<string, TaskArtifact[]> = {
  'task-101': [
    {
      name: 'pool_tuning.sql',
      size_bytes: 412,
      mime_type: 'text/plain',
      download_url: '#demo-pool_tuning.sql',
      preview_content: `-- Rekomendasi tuning PostgreSQL pool\nALTER SYSTEM SET max_connections = 100;\nALTER SYSTEM SET shared_buffers = '256MB';\n-- SQLx pool config: max_connections = 20`,
    },
    {
      name: 'deploy-patch.yml',
      size_bytes: 538,
      mime_type: 'text/yaml',
      download_url: '#demo-deploy-patch.yml',
      preview_content: `name: Apply Pool Patch\non: [workflow_dispatch]\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "Applying SQLx max_connections=20"`,
    },
  ],
  'task-201': [
    {
      name: 'promo-shorts.mp4',
      size_bytes: 2_450_120,
      mime_type: 'video/mp4',
      download_url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    },
    {
      name: 'caption.txt',
      size_bytes: 284,
      mime_type: 'text/plain',
      download_url: '#demo-caption.txt',
      preview_content: `Judul: Pusat Kendali AI di HP!\n\nKelola agen AI, review video, dan klik Setujui langsung dari genggaman.\n#AI #Automation #Shorts`,
    },
  ],
};

let mockSettings: NotificationSettings = {
  telegram_bot_token: null,
  telegram_bot_token_masked: null,
  has_telegram_bot_token: false,
  telegram_chat_id: null,
  notification_webhook_url: null,
  notify_webhook_url: null,
};
const nowIso = (offsetMinutes = 0) =>
  new Date(Date.now() + offsetMinutes * 60_000).toISOString();

const uid = newTaskKey;

const maskKey = (raw?: string | null): string | null => {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  return `••••${trimmed.slice(-4)}`;
};

let mockProviders: LlmProvider[] = [
  {
    id: 'prov-gemini-flash',
    name: 'Gemini 2.5 Flash',
    adapter_type: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    api_key_env_var: 'GEMINI_API_KEY',
    api_key_masked: '••••9f2A',
    model_name: 'gemini-2.5-flash',
    input_cost_per_1m: 0.15,
    output_cost_per_1m: 0.6,
    is_flat_rate: false,
    is_active: true,
    created_at: nowIso(-1440),
  },
  {
    id: 'prov-claude-sonnet',
    name: 'Claude 3.7 Sonnet',
    adapter_type: 'claude',
    base_url: 'https://api.anthropic.com/v1',
    api_key_env_var: 'ANTHROPIC_API_KEY',
    api_key_masked: '••••4x9Q',
    model_name: 'claude-3-7-sonnet-latest',
    input_cost_per_1m: 3.0,
    output_cost_per_1m: 15.0,
    is_flat_rate: false,
    is_active: true,
    created_at: nowIso(-1400),
  },
  {
    id: 'prov-local-vllm',
    name: 'Local Llama 3.3 (Flat-Rate)',
    adapter_type: 'openai_compatible',
    base_url: 'http://localhost:8000/v1',
    api_key_env_var: 'LOCAL_LLM_KEY',
    api_key_masked: '••••0x00',
    model_name: 'llama-3.3-70b-instruct',
    input_cost_per_1m: 0,
    output_cost_per_1m: 0,
    is_flat_rate: true,
    is_active: true,
    created_at: nowIso(-1200),
  },
];

let mockDivisions: Division[] = [
  {
    id: 'div-it',
    name: 'IT & DevOps',
    monthly_budget_usd: 150,
    is_active: true,
    created_at: nowIso(-2000),
    pending_approvals_count: 1,
  },
  {
    id: 'div-content',
    name: 'Content Studio',
    monthly_budget_usd: 80,
    is_active: true,
    created_at: nowIso(-1900),
    pending_approvals_count: 1,
  },
  {
    id: 'div-research',
    name: 'Market Research',
    monthly_budget_usd: 120,
    is_active: true,
    created_at: nowIso(-1800),
    pending_approvals_count: 0,
  },
];

let mockAgents: Agent[] = [
  {
    id: 'agent-sre',
    division_id: 'div-it',
    name: 'KubeGuard',
    role: 'SRE Incident Triager',
    system_prompt:
      'Analyze cluster metrics, summarize anomalies, and propose safe rollback or scaling actions.',
    primary_provider_id: 'prov-gemini-flash',
    fallback_provider_id: 'prov-local-vllm',
    next_agent_id: 'agent-deployer',
    allowed_tools: ['http_fetch', 'k8s_read', 'slack_notify'],
    schedule_cron: '0 */6 * * *',
    is_active: true,
    created_at: nowIso(-1500),
  },
  {
    id: 'agent-deployer',
    division_id: 'div-it',
    name: 'ShipBot',
    role: 'Release Coordinator',
    system_prompt:
      'Generate release notes and execute deployment checklists after SRE approval.',
    primary_provider_id: 'prov-claude-sonnet',
    fallback_provider_id: 'prov-gemini-flash',
    next_agent_id: null,
    allowed_tools: ['git_tag', 'webhook_trigger'],
    schedule_cron: null,
    is_active: true,
    created_at: nowIso(-1480),
  },
  {
    id: 'agent-writer',
    division_id: 'div-content',
    name: 'CopyCraft',
    role: 'Technical Copywriter',
    system_prompt:
      'Draft concise, high-impact launch announcements and social threads.',
    primary_provider_id: 'prov-claude-sonnet',
    fallback_provider_id: 'prov-gemini-flash',
    next_agent_id: null,
    allowed_tools: ['web_search', 'markdown_export'],
    schedule_cron: '0 9 * * 1-5',
    is_active: true,
    created_at: nowIso(-1450),
  },
  {
    id: 'agent-analyst',
    division_id: 'div-research',
    name: 'SignalScout',
    role: 'Competitive Intelligence',
    system_prompt:
      'Monitor competitor releases and synthesize weekly executive briefings.',
    primary_provider_id: 'prov-gemini-flash',
    fallback_provider_id: null,
    next_agent_id: null,
    allowed_tools: ['web_search', 'rss_reader'],
    schedule_cron: '0 8 * * 1',
    is_active: true,
    created_at: nowIso(-1420),
  },
];

let mockMessagesByDivision: Record<string, Message[]> = {
  'div-it': [
    {
      task_id: 'task-101',
      agent_id: 'agent-sre',
      agent_name: 'KubeGuard',
      instruction: 'Audit PostgreSQL connection pool latency on prod-eu-west and recommend tuning.',
      output_result: {
        summary:
          'P95 pool acquisition spiked to 142ms during the 08:00 UTC batch sync. Recommend increasing SQLx max_connections from 10 to 20 and enabling prepared statement caching.',
        recommended_action: 'Apply pool config patch via ShipBot',
        pending_action: {
          proposal_id: '902ab0a2-eabe-42b8-bce1-aa170fe68492',
          version: 1,
          tool: 'webhook_post',
          target_label: 'Penerima simulasi',
          summary: 'Kirim ringkasan analisis koneksi PostgreSQL.',
        },
      },
      feedback: null,
      status: 'waiting_approval',
      logs: [
        { level: 'info', message: 'Task dequeued by worker-01', created_at: nowIso(-18) },
        { level: 'info', message: 'Called provider Gemini 2.5 Flash (latency: 640ms)', created_at: nowIso(-17) },
        { level: 'warn', message: 'Approval required before chaining to ShipBot', created_at: nowIso(-16) },
      ],
      created_at: nowIso(-18),
    },
    {
      task_id: 'task-100',
      agent_id: 'agent-deployer',
      agent_name: 'ShipBot',
      instruction: 'Verify Docker image memory footprint for core-api v0.4.2.',
      output_result: {
        summary: 'Verified musl release binary: 18.4MB RSS idle, 31.2MB under 200 req/s load. Well within <50MB target.',
      },
      feedback: null,
      status: 'approved',
      logs: [
        { level: 'info', message: 'Benchmark container spun up', created_at: nowIso(-95) },
        { level: 'info', message: 'Approved by operator', created_at: nowIso(-80) },
      ],
      created_at: nowIso(-96),
    },
  ],
  'div-content': [
    {
      task_id: 'task-201',
      agent_id: 'agent-writer',
      agent_name: 'CopyCraft',
      instruction: 'Write a 3-bullet changelog post for our new Mobile PWA Group Chat release.',
      output_result: {
        draft:
          '• Manage AI divisions from your phone like a group chat\n• One-tap Approve, Revise, or Reject with automatic agent chaining\n• Real-time FinOps budget tracking across pay-as-you-go & flat-rate LLMs',
      },
      feedback: null,
      status: 'waiting_approval',
      logs: [
        { level: 'info', message: 'Draft generated via Claude 3.7 Sonnet', created_at: nowIso(-35) },
      ],
      created_at: nowIso(-36),
    },
  ],
  'div-research': [],
};

const commandIntents = new Map<string, { fingerprint: string; taskId: string }>();
const taskInputs = new Map<string, unknown>();
const taskParents = new Map<string, string>();

function toTask(divisionId: string, message: Message): Task {
  return {
    id: message.task_id,
    division_id: divisionId,
    agent_id: message.agent_id,
    parent_task_id: taskParents.get(message.task_id) ?? null,
    instruction: message.instruction,
    input_payload: taskInputs.get(message.task_id) ?? {},
    output_result: message.output_result,
    feedback: message.feedback,
    status: message.status,
    created_at: message.created_at,
    updated_at: message.logs.at(-1)?.created_at ?? message.created_at,
  };
}

function simulateWork(message: Message, output: unknown) {
  setTimeout(() => {
    if (message.status !== 'queued') return;
    message.status = 'waiting_approval';
    message.output_result = output;
    message.logs = [...message.logs, { level: 'info', message: 'Simulasi worker selesai', created_at: nowIso() }];
    recomputePendingCounts();
  }, 600);
}

function recomputePendingCounts() {
  mockDivisions = mockDivisions.map((div) => {
    const msgs = mockMessagesByDivision[div.id] ?? [];
    const pending = msgs.filter((m) => m.status === 'waiting_approval').length;
    return { ...div, pending_approvals_count: pending };
  });
}

export const mockApi = {
  getDivisions: async (): Promise<Division[]> => {
    recomputePendingCounts();
    return [...mockDivisions];
  },
  createDivision: async (payload: CreateDivisionPayload): Promise<Division> => {
    const div: Division = {
      id: uid(),
      name: payload.name,
      monthly_budget_usd: payload.monthly_budget_usd,
      is_active: payload.is_active ?? true,
      created_at: nowIso(),
      pending_approvals_count: 0,
    };
    mockDivisions = [...mockDivisions, div];
    mockMessagesByDivision[div.id] = [];
    return div;
  },
  getProviders: async (): Promise<LlmProvider[]> => [...mockProviders],
  createProvider: async (payload: CreateProviderPayload): Promise<LlmProvider> => {
    const p: LlmProvider = {
      id: uid(),
      name: payload.name,
      adapter_type: payload.adapter_type,
      base_url: payload.base_url,
      api_key_env_var: payload.api_key_env_var ?? null,
      api_key_masked: maskKey(payload.api_key),
      model_name: payload.model_name,
      input_cost_per_1m: payload.input_cost_per_1m,
      output_cost_per_1m: payload.output_cost_per_1m,
      is_flat_rate: payload.is_flat_rate,
      is_active: payload.is_active ?? true,
      created_at: nowIso(),
    };
    mockProviders = [...mockProviders, p];
    return p;
  },
  updateProvider: async (
    id: string,
    payload: UpdateProviderPayload,
  ): Promise<LlmProvider> => {
    let updated: LlmProvider | undefined;
    mockProviders = mockProviders.map((p) => {
      if (p.id !== id) return p;
      const { api_key, ...rest } = payload;
      updated = {
        ...p,
        ...rest,
        api_key_masked: api_key !== undefined ? maskKey(api_key) : p.api_key_masked,
      };
      return updated;
    });
    if (!updated) throw new Error('Provider not found');
    return updated;
  },
  deleteProvider: async (id: string): Promise<void> => {
    mockProviders = mockProviders.filter((p) => p.id !== id);
  },
  testLlm: async (payload: TestLlmPayload): Promise<TestLlmResponse> => {
    const provider = mockProviders.find((p) => p.id === payload.provider_id);
    const inputTokens = Math.max(24, Math.round((payload.system_prompt.length + payload.prompt.length) / 4));
    const outputTokens = 68;
    const cost =
      provider && !provider.is_flat_rate
        ? (inputTokens / 1_000_000) * provider.input_cost_per_1m +
          (outputTokens / 1_000_000) * provider.output_cost_per_1m
        : 0;
    return {
      content: `[Demo Response via ${provider?.name ?? 'Provider'}]\nPrompt received: "${payload.prompt.slice(0, 80)}"\nSystem ready and adapter handshake verified.`,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      estimated_cost_usd: Number(cost.toFixed(6)),
      latency_ms: 412,
    };
  },
  getAgents: async (divisionId?: string): Promise<Agent[]> => {
    if (!divisionId) return [...mockAgents];
    return mockAgents.filter((a) => a.division_id === divisionId);
  },
  createAgent: async (payload: CreateAgentPayload): Promise<Agent> => {
    const a: Agent = {
      id: uid(),
      division_id: payload.division_id,
      name: payload.name,
      role: payload.role,
      system_prompt: payload.system_prompt,
      primary_provider_id: payload.primary_provider_id,
      fallback_provider_id: payload.fallback_provider_id ?? null,
      next_agent_id: payload.next_agent_id ?? null,
      allowed_tools: payload.allowed_tools,
      schedule_cron: payload.schedule_cron ?? null,
      is_active: payload.is_active ?? true,
      created_at: nowIso(),
    };
    mockAgents = [...mockAgents, a];
    return a;
  },
  updateAgent: async (id: string, payload: UpdateAgentPayload): Promise<Agent> => {
    let updated: Agent | undefined;
    mockAgents = mockAgents.map((a) => {
      if (a.id !== id) return a;
      updated = { ...a, ...payload };
      return updated;
    });
    if (!updated) throw new Error('Agent not found');
    return updated;
  },
  getDivisionMessages: async (divisionId: string): Promise<Message[]> => {
    return (mockMessagesByDivision[divisionId] ?? []).map((message) => ({ ...message })).sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
  },
  sendCommand: async (
    divisionId: string,
    payload: SendCommandPayload,
    idempotencyKey: string,
  ): Promise<Task> => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      throw new ApiError(400, 'Idempotency-Key harus berupa UUID v4', 'INVALID_IDEMPOTENCY_KEY');
    }
    const agent = mockAgents.find((a) => a.id === payload.agent_id);
    if (!agent?.is_active || agent.division_id !== divisionId) {
      throw new ApiError(400, 'Agen tidak aktif atau tidak tersedia di divisi ini');
    }
    const fingerprint = commandFingerprint(payload);
    const key = `${divisionId}/${idempotencyKey}`;
    const intent = commandIntents.get(key);
    if (intent) {
      if (intent.fingerprint !== fingerprint) {
        throw new ApiError(409, 'Kunci pengiriman sudah digunakan', 'IDEMPOTENCY_CONFLICT');
      }
      const existing = mockMessagesByDivision[divisionId].find((message) => message.task_id === intent.taskId);
      if (existing) return toTask(divisionId, existing);
    }
    const task: Message = {
      task_id: uid(),
      agent_id: payload.agent_id,
      agent_name: agent.name,
      instruction: payload.instruction,
      output_result: null,
      feedback: null,
      status: 'queued',
      logs: [{ level: 'info', message: 'Tugas demo masuk antrean', created_at: nowIso() }],
      created_at: nowIso(),
    };
    mockMessagesByDivision[divisionId] = [...(mockMessagesByDivision[divisionId] ?? []), task];
    commandIntents.set(key, { fingerprint, taskId: task.task_id });
    taskInputs.set(task.task_id, payload.input_payload ?? {});
    simulateWork(task, { summary: `Hasil simulasi untuk "${payload.instruction}".` });
    return toTask(divisionId, task);
  },
  performTaskAction: async (taskId: string, payload: TaskActionPayload): Promise<Task> => {
    for (const [divId, list] of Object.entries(mockMessagesByDivision)) {
      const idx = list.findIndex((t) => t.task_id === taskId);
      if (idx === -1) continue;
      const target = list[idx];
      const proposal = getPendingAction(target.output_result);
      if (payload.proposal_id !== proposal?.proposal_id) {
        throw new ApiError(409, 'Proposal sudah berubah', 'STALE_PROPOSAL');
      }
      if (target.status !== 'waiting_approval') {
        throw new ApiError(409, 'Tugas tidak sedang menunggu persetujuan', 'TASK_STATE_CONFLICT');
      }
      if (payload.action === 'revise' && !payload.feedback?.trim()) {
        throw new ApiError(400, 'Isi catatan revisi', 'FEEDBACK_REQUIRED');
      }
      target.feedback = payload.feedback ?? null;
      if (payload.action === 'approve' && proposal) {
        target.status = 'queued';
        target.output_result = null;
        simulateWork(target, { summary: 'Simulasi aksi selesai. Hasil siap diperiksa.' });
      } else if (payload.action === 'approve') {
        target.status = 'approved';
        target.logs = [
          ...target.logs,
          { level: 'info', message: 'Approved by operator', created_at: nowIso() },
        ];
        const agent = mockAgents.find((a) => a.id === target.agent_id);
        if (agent?.next_agent_id) {
          const nextAgent = mockAgents.find((a) => a.id === agent.next_agent_id);
          if (nextAgent) {
            const childId = uid();
            taskParents.set(childId, taskId);
            list.push({
              task_id: childId,
              agent_id: nextAgent.id,
              agent_name: nextAgent.name,
              instruction: `[Chained from ${agent.name}] Continue work based on approved task ${taskId.slice(0, 8)}`,
              output_result: {
                summary: `[Demo Chained Output] ${nextAgent.name} received approved handoff from ${agent.name} and prepared next step.`,
              },
              feedback: null,
              status: 'waiting_approval',
              logs: [
                {
                  level: 'info',
                  message: `Auto-chained from ${agent.name} (${taskId})`,
                  created_at: nowIso(),
                },
              ],
              created_at: nowIso(),
            });
          }
        }
      } else if (payload.action === 'revise') {
        target.status = 'queued';
        target.output_result = null;
        target.logs = [
          ...target.logs,
          {
            level: 'warn',
            message: `Revision requested: ${payload.feedback || 'No feedback provided'}`,
            created_at: nowIso(),
          },
        ];
        simulateWork(target, {
          summary: `Hasil simulasi setelah revisi: ${payload.feedback}`,
          ...(proposal ? {
            pending_action: { ...proposal, proposal_id: uid(), version: proposal.version + 1 },
          } : {}),
        });
      } else if (payload.action === 'reject') {
        target.status = 'rejected';
        target.logs = [
          ...target.logs,
          { level: 'error', message: 'Rejected by operator', created_at: nowIso() },
        ];
      }
      mockMessagesByDivision[divId] = [...list];
      recomputePendingCounts();
      return toTask(divId, target);
    }
    throw new ApiError(404, 'Tugas tidak ditemukan');
  },
  getUsageSummary: async (): Promise<UsageSummary> => ({
    today_cost_usd: 4.82,
    month_cost_usd: 112.45,
    total_tokens: 18_420_500,
    by_division: mockDivisions.map((d, i) => ({
      division_id: d.id,
      division_name: d.name,
      cost_usd: [64.2, 31.8, 16.45][i] ?? 0,
      budget_usd: d.monthly_budget_usd,
    })),
  }),
  getTools: async (): Promise<AvailableTool[]> => [...DEFAULT_TOOLS],
  getSettings: async (): Promise<NotificationSettings> => ({ ...mockSettings }),
  updateSettings: async (payload: UpdateSettingsPayload): Promise<NotificationSettings> => {
    const token = payload.telegram_bot_token?.trim();
    if (token === '') throw new ApiError(400, 'Kirim null untuk menghapus token');
    const masked = payload.telegram_bot_token === null
      ? null
      : token && !token.startsWith('••••')
        ? (Array.from(token).length < 8 ? '••••' : maskKey(token))
        : mockSettings.telegram_bot_token_masked;
    const webhook = payload.notification_webhook_url !== undefined
      ? payload.notification_webhook_url
      : payload.notify_webhook_url;
    if (webhook?.trim() && !/^https?:\/\//i.test(webhook.trim())) {
      throw new ApiError(400, 'URL webhook harus menggunakan HTTP atau HTTPS');
    }
    const webhookValue = webhook === undefined ? mockSettings.notification_webhook_url : webhook?.trim() || null;
    mockSettings = {
      telegram_bot_token: masked,
      telegram_bot_token_masked: masked,
      has_telegram_bot_token: masked !== null,
      telegram_chat_id:
        payload.telegram_chat_id !== undefined
          ? payload.telegram_chat_id?.trim() || null
          : mockSettings.telegram_chat_id,
      notification_webhook_url: webhookValue,
      notify_webhook_url: webhookValue,
    };
    return { ...mockSettings };
  },
  getTaskArtifacts: async (taskId: string): Promise<TaskArtifact[]> => {
    return [...(mockArtifactsByTask[taskId] ?? [])];
  },
};
