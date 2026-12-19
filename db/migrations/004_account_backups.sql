-- Create one backup per account. Seed only the current recoverable games.
CREATE TABLE IF NOT EXISTS qcloud.account_backups (
  owner_id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  archive jsonb,
  revision integer NOT NULL DEFAULT 0,
  backed_up_at timestamptz
);
-- statement
ALTER TABLE qcloud.account_backups ENABLE ROW LEVEL SECURITY;
-- statement
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'qcloud'
      AND tablename = 'account_backups' AND policyname = 'qcloud_backup_owner'
  ) THEN
    CREATE POLICY qcloud_backup_owner ON qcloud.account_backups TO q_hybrid_app
      USING (owner_id = current_setting('qcloud.owner', true))
      WITH CHECK (owner_id = current_setting('qcloud.owner', true));
  END IF;
END $policy$;
-- statement
GRANT SELECT, INSERT, UPDATE ON qcloud.account_backups TO q_hybrid_app;
-- statement
INSERT INTO qcloud.account_backups (owner_id, archive, revision, backed_up_at)
SELECT owner_id, jsonb_build_object('schemaVersion', 1, 'games',
       jsonb_agg(payload ORDER BY payload->>'savedAt' DESC, game_id)), 1, max(updated_at)
FROM qcloud.saved_games
WHERE deleted_at IS NULL
GROUP BY owner_id
ON CONFLICT (owner_id) DO NOTHING;
