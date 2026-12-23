export type AdapterType = 'openai_compatible' | 'gemini' | 'claude';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'approved'
  | 'rejected'
  | 'failed';

export type LogLevel = 'info' | 'warn' | 'error';

export type TaskActionType = 'approve' | 'revise' | 'reject';

export interface HealthResponse {
  status: string;
  db: string;
}

export interface Division {
  id: string;
  name: string;
  monthly_budget_usd: number;
  is_active: boolean;
  created_at: string;
  pending_approvals_count?: number;
}

export interface CreateDivisionPayload {
  name: string;
  monthly_budget_usd: number;
  is_active?: boolean;
}

export interface LlmProvider {
  id: string;
  name: string;
  adapter_type: AdapterType;
  base_url: string;
  api_key_env_var?: string | null;
  api_key_masked?: string | null;
  model_name: string;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
  is_flat_rate: boolean;
  is_active: boolean;
  created_at: string;
}

export interface CreateProviderPayload {
  name: string;
  adapter_type: AdapterType;
  base_url: string;
  api_key?: string | null;
  api_key_env_var?: string | null;
  model_name: string;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
  is_flat_rate: boolean;
  is_active?: boolean;
}

export interface UpdateProviderPayload {
  name?: string;
  adapter_type?: AdapterType;
  base_url?: string;
  api_key?: string | null;
  api_key_env_var?: string | null;
  model_name?: string;
  input_cost_per_1m?: number;
  output_cost_per_1m?: number;
  is_flat_rate?: boolean;
  is_active?: boolean;
}

export interface TestLlmPayload {
  provider_id: string;
  system_prompt: string;
  prompt: string;
}

export interface TestLlmResponse {
  content: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  latency_ms: number;
}

export interface Agent {
  memory_enabled?: boolean;
  supervisor?: boolean;
  id: string;
  division_id: string;
  name: string;
  role: string;
  system_prompt: string;
  primary_provider_id: string;
  fallback_provider_id: string | null;
  next_agent_id: string | null;
  allowed_tools: string[];
  schedule_cron: string | null;
  is_active: boolean;
  created_at: string;
}

export interface CreateAgentPayload {
  division_id: string;
  name: string;
  role: string;
  system_prompt: string;
  primary_provider_id: string;
  fallback_provider_id?: string | null;
  next_agent_id?: string | null;
  allowed_tools: string[];
  schedule_cron?: string | null;
  is_active?: boolean;
}

export interface UpdateAgentPayload {
  name?: string;
  role?: string;
  system_prompt?: string;
  primary_provider_id?: string;
  fallback_provider_id?: string | null;
  next_agent_id?: string | null;
  allowed_tools?: string[];
  schedule_cron?: string | null;
  is_active?: boolean;
}

export interface TaskLog {
  level: LogLevel;
  message: string;
  created_at: string;
}

export interface Message {
  task_id: string;
  agent_id: string;
  agent_name: string;
  instruction: string;
  output_result: unknown;
  feedback: string | null;
  status: TaskStatus;
  logs: TaskLog[];
  created_at: string;
}

export interface Task {
  id: string;
  division_id: string;
  agent_id: string;
  parent_task_id: string | null;
  instruction: string;
  input_payload: unknown;
  output_result: unknown;
  feedback: string | null;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
}

export interface PendingAction {
  proposal_id: string;
  version: number;
  tool: string;
  target_label: string;
  summary: string;
}

export interface SendCommandPayload {
  agent_id: string;
  instruction: string;
  input_payload?: Record<string, unknown>;
}

export interface TaskActionPayload {
  action: TaskActionType;
  feedback?: string;
  proposal_id?: string;
}

export interface DivisionUsage {
  division_id: string;
  division_name: string;
  cost_usd: number;
  budget_usd: number;
}

export interface UsageSummary {
  today_cost_usd: number;
  month_cost_usd: number;
  total_tokens: number;
  by_division: DivisionUsage[];
}

export interface AvailableTool {
  name: string;
  description: string;
}

export interface NotificationSettings {
  telegram_bot_token: string | null;
  telegram_bot_token_masked: string | null;
  has_telegram_bot_token: boolean;
  telegram_chat_id: string | null;
  notification_webhook_url: string | null;
  notify_webhook_url: string | null;
}

export interface UpdateSettingsPayload {
  telegram_bot_token?: string | null;
  telegram_chat_id?: string | null;
  notification_webhook_url?: string | null;
  notify_webhook_url?: string | null;
}

export interface TaskArtifact {
  name: string;
  size_bytes: number;
  mime_type: string;
  download_url: string;
  preview_content?: string;
}

export type UserRole = 'admin' | 'member' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  active: boolean;
}

export interface AuthStatusResponse {
  needs_setup: boolean;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface AuthCredentialsPayload {
  email: string;
  password: string;
}

export interface CreateUserPayload {
  email: string;
  password: string;
  role: UserRole;
}

export interface UpdateUserPayload {
  role?: UserRole;
  active?: boolean;
  password?: string;
}
