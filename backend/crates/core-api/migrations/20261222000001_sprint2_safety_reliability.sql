-- Sprint 2: Idempotency, Immutable Action Proposals, Decision Audit, Worker Leases & Usage Deduplication

ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS worker_id TEXT,
    ADD COLUMN IF NOT EXISTS claim_token UUID,
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS approved_proposal_id UUID;

CREATE INDEX IF NOT EXISTS tasks_lease_idx
    ON tasks (lease_expires_at)
    WHERE status = 'running';

CREATE TABLE IF NOT EXISTS command_idempotency (
    division_id UUID NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
    idempotency_key UUID NOT NULL,
    request_payload JSONB NOT NULL,
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (division_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS action_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    proposal_version INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    arguments_snapshot JSONB NOT NULL,
    artifact_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_label TEXT NOT NULL,
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'approved',
            'rejected',
            'superseded',
            'executing',
            'executed',
            'reconcile_required',
            'failed'
        )
    ),
    decided_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    decision_feedback TEXT,
    execution_claim_token UUID,
    execution_started_at TIMESTAMPTZ,
    execution_completed_at TIMESTAMPTZ,
    execution_result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (task_id, proposal_version)
);

CREATE UNIQUE INDEX IF NOT EXISTS action_proposals_one_pending_idx
    ON action_proposals (task_id)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS action_proposals_task_idx
    ON action_proposals (task_id, created_at DESC);

ALTER TABLE tasks
    ADD CONSTRAINT tasks_approved_proposal_fk
    FOREIGN KEY (approved_proposal_id) REFERENCES action_proposals(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION enforce_action_proposal_immutability()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.task_id IS DISTINCT FROM OLD.task_id
       OR NEW.proposal_version IS DISTINCT FROM OLD.proposal_version
       OR NEW.tool_name IS DISTINCT FROM OLD.tool_name
       OR NEW.arguments_snapshot IS DISTINCT FROM OLD.arguments_snapshot
       OR NEW.artifact_refs IS DISTINCT FROM OLD.artifact_refs
       OR NEW.target_label IS DISTINCT FROM OLD.target_label
       OR NEW.summary IS DISTINCT FROM OLD.summary
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'action_proposals snapshot fields are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER action_proposals_immutable
    BEFORE UPDATE ON action_proposals
    FOR EACH ROW EXECUTE FUNCTION enforce_action_proposal_immutability();

CREATE TABLE IF NOT EXISTS action_decision_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    proposal_id UUID NOT NULL REFERENCES action_proposals(id) ON DELETE CASCADE,
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    proposal_version INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject', 'revise')),
    actor_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
    actor_email TEXT NOT NULL,
    feedback TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS action_decision_audit_task_idx
    ON action_decision_audit (task_id, created_at DESC);

ALTER TABLE api_usage
    ADD COLUMN IF NOT EXISTS claim_token UUID,
    ADD COLUMN IF NOT EXISTS step_seq INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS api_usage_claim_step_idx
    ON api_usage (task_id, claim_token, step_seq)
    WHERE claim_token IS NOT NULL AND step_seq IS NOT NULL;
