CREATE TABLE app_users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text UNIQUE NOT NULL,
 password_hash bytea NOT NULL,
 salt bytea NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','member','viewer')),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE app_sessions (
 digest bytea PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES app_users ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '12 hours'
);
CREATE INDEX sessions_user ON app_sessions(user_id);
