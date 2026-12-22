ALTER TABLE agents
 ADD COLUMN memory_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN memory_since timestamptz,
 ADD COLUMN supervisor boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT supervisor_route CHECK (NOT supervisor OR next_agent_id IS NULL);
CREATE INDEX approved_memory ON tasks(agent_id,updated_at DESC) WHERE status='approved';
CREATE TABLE knowledge_docs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 division_id uuid NOT NULL REFERENCES divisions ON DELETE CASCADE,
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 50000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(division_id,title)
);
