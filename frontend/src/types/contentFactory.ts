export type IntegrationCategory =
  | 'ai_provider'
  | 'media_provider'
  | 'cloud_storage'
  | 'social_media';

export type IntegrationAuthMethod = 'oauth' | 'api_key';

export type IntegrationConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'expired'
  | 'error'
  | 'connecting';

export type IntegrationProviderId =
  | 'google_gemini'
  | 'google_tts'
  | 'elevenlabs'
  | 'pexels'
  | 'pixabay'
  | 'google_drive'
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'facebook';

export type ContentPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';

export interface IntegrationAccount {
  id: IntegrationProviderId;
  name: string;
  category: IntegrationCategory;
  auth_method: IntegrationAuthMethod;
  status: IntegrationConnectionStatus;
  account_name: string | null;
  token_status: string | null;
  token_expires_at: string | null;
  error_message: string | null;
  last_checked_at: string | null;
  last_latency_ms: number | null;
  docs_url: string;
  api_guide_steps: string[];
  required_permissions: string[];
  is_demo: boolean;
}

export interface ConnectIntegrationPayload {
  api_key?: string;
  account_label?: string;
  reconnect?: boolean;
}

export interface OAuthStartResponse {
  authorization_url: string;
  state: string;
  provider_id: IntegrationProviderId;
}

export interface TestIntegrationResponse {
  ok: boolean;
  latency_ms: number;
  message: string;
  checked_at: string;
  token_status?: string | null;
}

export type ApprovalMode =
  | 'manual_per_stage'
  | 'before_publish'
  | 'auto_verified';

export type SubtitleMode = 'word_highlight' | 'bottom_line' | 'off';

export interface StudioProjectInput {
  project_name: string;
  category: string;
  target_audience: string;
  language: string;
  video_count: number;
  duration_seconds: number;
  narration_style: string;
  visual_style: string;
  voice_type: string;
  video_template: string;
  subtitle_mode: SubtitleMode;
  background_music: string;
  platforms: ContentPlatform[];
  schedule_at: string;
  timezone: string;
  cost_limit_usd: number;
  approval_mode: ApprovalMode;
}

export type PipelineStageKey =
  | 'riset'
  | 'script'
  | 'storyboard'
  | 'visual'
  | 'voice_over'
  | 'assembly'
  | 'editing'
  | 'quality_control'
  | 'google_drive'
  | 'publishing';

export type PipelineStageStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'waiting_approval';

export interface PipelineStage {
  key: PipelineStageKey;
  label: string;
  status: PipelineStageStatus;
  progress: number;
  duration_seconds: number | null;
  cost_usd: number | null;
  preview: string | null;
  safe_logs: string[];
}

export interface ProductionJob {
  id: string;
  project_name: string;
  category: string;
  platforms: ContentPlatform[];
  video_count: number;
  cost_limit_usd: number;
  total_cost_usd: number;
  approval_mode: ApprovalMode;
  created_at: string;
  timezone: string;
  is_demo: boolean;
  stages: PipelineStage[];
}

export type ContentApprovalStatus = 'waiting_approval' | 'approved' | 'rejected';

export interface PublishedLink {
  platform: ContentPlatform;
  account_name: string;
  url: string;
  published_at: string;
}

export interface ContentLibraryItem {
  id: string;
  job_id: string;
  title: string;
  category: string;
  duration_seconds: number;
  aspect_ratio: '9:16' | '16:9' | '1:1';
  thumbnail_accent: string;
  thumbnail_label: string;
  video_preview_url: string | null;
  script: string;
  caption: string;
  hashtags: string[];
  approval_status: ContentApprovalStatus;
  rejection_note: string | null;
  drive_url: string | null;
  published_links: PublishedLink[];
  platforms: ContentPlatform[];
  created_at: string;
  updated_at: string;
  is_demo: boolean;
}

export interface UpdateLibraryItemPayload {
  title: string;
  script: string;
  caption: string;
  hashtags: string[];
}

export interface CalendarScheduleItem {
  id: string;
  content_id: string;
  content_title: string;
  platform: ContentPlatform;
  account_name: string;
  scheduled_at: string; // ISO string with +07:00 or UTC rendered in Asia/Jakarta
  timezone: string;
  status: 'scheduled' | 'waiting_approval' | 'published' | 'failed';
  is_demo: boolean;
}

export interface CreateCalendarSchedulePayload {
  content_id: string;
  platform: ContentPlatform;
  account_name: string;
  scheduled_at: string;
  timezone: string;
}

export interface ContentFactorySourceStatus {
  mode: 'demo' | 'live';
  live_backend_available: boolean;
  notice: string | null;
}

export interface ContentFactorySnapshot {
  source: ContentFactorySourceStatus;
  integrations: IntegrationAccount[];
  jobs: ProductionJob[];
  library: ContentLibraryItem[];
  calendar: CalendarScheduleItem[];
}
