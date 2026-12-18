CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE divisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT UNIQUE NOT NULL,
    monthly_budget_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE llm_providers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT UNIQUE NOT NULL,
    adapter_type TEXT NOT NULL CHECK (adapter_type IN ('openai_compatible','gemini','claude')),
    base_url TEXT NOT NULL,
    api_key_env_var TEXT NOT NULL,
    model_name TEXT NOT NULL,
    input_cost_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0,
    output_cost_per_1m DOUBLE PRECISION NOT NULL DEFAULT 0,
    is_flat_rate BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    division_id UUID NOT NULL REFERENCES divisions(id),
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    system_prompt TEXT NOT NULL,
    primary_provider_id UUID NOT NULL REFERENCES llm_providers(id),
    fallback_provider_id UUID REFERENCES llm_providers(id),
    next_agent_id UUID REFERENCES agents(id),
    allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
    schedule_cron TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    division_id UUID NOT NULL REFERENCES divisions(id),
    agent_id UUID NOT NULL REFERENCES agents(id),
    parent_task_id UUID REFERENCES tasks(id),
    instruction TEXT NOT NULL,
    input_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    output_result JSONB,
    feedback TEXT,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','waiting_approval','approved','rejected','failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tasks_queue_idx ON tasks (created_at) WHERE status = 'queued';
CREATE INDEX tasks_division_idx ON tasks (division_id, created_at);
CREATE UNIQUE INDEX tasks_schedule_unique_idx ON tasks (agent_id, (input_payload->>'scheduled_for'))
    WHERE input_payload ? 'scheduled_for';

CREATE TABLE task_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('info','warn','error')),
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX task_logs_task_idx ON task_logs (task_id, created_at);

CREATE TABLE api_usage (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    division_id UUID NOT NULL REFERENCES divisions(id),
    agent_id UUID NOT NULL REFERENCES agents(id),
    task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
    provider_id UUID NOT NULL REFERENCES llm_providers(id),
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX api_usage_created_idx ON api_usage (created_at);
