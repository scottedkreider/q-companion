-- Q Companion preview archive snapshots, migration 001.
CREATE TABLE IF NOT EXISTS archive_backups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 1000000)
);
CREATE INDEX IF NOT EXISTS archive_backups_owner_latest ON archive_backups (owner_id, id DESC);
