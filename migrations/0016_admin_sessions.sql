-- Keep only hashes of admin bearer tokens so logout can revoke them server-side.
CREATE TABLE IF NOT EXISTS admin_sessions (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
