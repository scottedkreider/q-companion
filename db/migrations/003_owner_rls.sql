-- Run once on the hybrid database after creating the non-owner, non-BYPASSRLS role q_hybrid_app.
CREATE POLICY qcloud_owner_games ON qcloud.saved_games TO q_hybrid_app USING (owner_id = current_setting('qcloud.owner', true)) WITH CHECK (owner_id = current_setting('qcloud.owner', true));
CREATE POLICY qcloud_owner_versions ON qcloud.saved_game_versions TO q_hybrid_app USING (owner_id = current_setting('qcloud.owner', true)) WITH CHECK (owner_id = current_setting('qcloud.owner', true));
ALTER TABLE qcloud.saved_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE qcloud.saved_game_versions ENABLE ROW LEVEL SECURITY;
