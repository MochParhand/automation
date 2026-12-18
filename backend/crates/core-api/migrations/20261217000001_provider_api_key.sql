ALTER TABLE llm_providers
    ADD COLUMN api_key TEXT,
    ALTER COLUMN api_key_env_var DROP NOT NULL;
