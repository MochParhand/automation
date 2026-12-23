CREATE TABLE content_projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    division_id UUID NOT NULL REFERENCES divisions(id),
    agent_id UUID NOT NULL REFERENCES agents(id),
    created_by UUID NOT NULL REFERENCES app_users(id),
    idempotency_key UUID NOT NULL,
    request JSONB NOT NULL CHECK (jsonb_typeof(request) = 'object'),
    publish_at TIMESTAMPTZ,
    budget_microusd BIGINT CHECK (budget_microusd >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_at TIMESTAMPTZ,
    UNIQUE (division_id, idempotency_key)
);

-- Inputs, outputs, status, attempts, logs and decisions remain on the existing task tables.
CREATE TABLE content_steps (
    project_id UUID NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
    ordinal SMALLINT NOT NULL CHECK (ordinal BETWEEN 1 AND 11),
    stage TEXT NOT NULL,
    task_id UUID NOT NULL UNIQUE REFERENCES tasks(id),
    run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
    retry_floor INTEGER NOT NULL DEFAULT 0 CHECK (retry_floor >= 0),
    simulated_cost_microusd BIGINT NOT NULL DEFAULT 0 CHECK (simulated_cost_microusd >= 0),
    PRIMARY KEY (project_id, ordinal)
);

CREATE TABLE content_connected_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES app_users(id),
    provider TEXT NOT NULL CHECK (provider IN ('google_drive', 'youtube')),
    external_id TEXT NOT NULL,
    label TEXT NOT NULL,
    scopes TEXT[] NOT NULL,
    destinations JSONB NOT NULL DEFAULT '[]',
    encrypted_tokens TEXT,
    expires_at TIMESTAMPTZ,
    status TEXT NOT NULL CHECK (status IN ('connected', 'reauthorization_required', 'disconnected')),
    revision BIGINT NOT NULL DEFAULT 0,
    UNIQUE (owner_id, provider, external_id)
);

CREATE TABLE content_oauth_states (
    state_digest TEXT PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES app_users(id),
    provider TEXT NOT NULL CHECK (provider IN ('google_drive', 'youtube')),
    verifier_encrypted TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE content_deliveries (
    project_id UUID NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    destination TEXT NOT NULL,
    mock BOOLEAN NOT NULL,
    task_id UUID NOT NULL REFERENCES tasks(id),
    proposal_id UUID NOT NULL REFERENCES action_proposals(id),
    status TEXT NOT NULL CHECK (status IN ('pending', 'uploading', 'complete', 'reconcile_required')),
    bytes_committed BIGINT NOT NULL DEFAULT 0 CHECK (bytes_committed >= 0),
    session_encrypted TEXT,
    external_id TEXT,
    external_url TEXT,
    metadata JSONB NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, platform, destination, mock)
);

CREATE FUNCTION content_enqueue_stage(project_uuid UUID, step_number SMALLINT, previous_task UUID)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
    project content_projects%ROWTYPE;
    next_task UUID := gen_random_uuid();
    stages CONSTANT TEXT[] := ARRAY[
        'research', 'content_planner', 'script_writer', 'storyboard', 'visual_assets',
        'voice_over', 'content_assembly', 'video_editor', 'quality_control', 'google_drive',
        'social_publisher'
    ];
BEGIN
    SELECT * INTO STRICT project FROM content_projects WHERE id = project_uuid FOR UPDATE;
    IF project.cancelled_at IS NOT NULL OR step_number NOT BETWEEN 1 AND 11 THEN
        RETURN NULL;
    END IF;
    INSERT INTO tasks (id, division_id, agent_id, parent_task_id, instruction, input_payload)
    VALUES (next_task, project.division_id, project.agent_id, previous_task,
            'Content Factory / ' || stages[step_number],
            jsonb_build_object('project_id', project_uuid, 'stage', stages[step_number], 'previous_task_id', previous_task));
    INSERT INTO content_steps (project_id, ordinal, stage, task_id, run_after)
    VALUES (project_uuid, step_number, stages[step_number], next_task,
            CASE WHEN step_number = 11 THEN COALESCE(project.publish_at, now()) ELSE now() END);
    INSERT INTO task_logs (task_id, level, message)
    VALUES (next_task, 'info', 'Tahap Content Factory dijadwalkan');
    RETURN next_task;
END;
$$;

CREATE FUNCTION content_advance_on_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    step content_steps%ROWTYPE;
BEGIN
    SELECT * INTO step FROM content_steps WHERE task_id = NEW.id;
    IF FOUND AND step.ordinal < 11 THEN
        PERFORM content_enqueue_stage(step.project_id, (step.ordinal + 1)::SMALLINT, NEW.id);
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER content_advance_after_approval
AFTER UPDATE OF status ON tasks FOR EACH ROW
WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION content_advance_on_approval();
