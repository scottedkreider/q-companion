-- Hybrid cloud storage. Apply only to the intended database branch.
CREATE SCHEMA IF NOT EXISTS qcloud;
CREATE TABLE IF NOT EXISTS qcloud.saved_games (
 owner_id text NOT NULL, game_id text NOT NULL, schema_version integer NOT NULL DEFAULT 1,
 payload jsonb, revision integer NOT NULL CHECK (revision > 0), content_hash text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
 PRIMARY KEY(owner_id,game_id),
 CHECK ((deleted_at IS NULL AND payload IS NOT NULL AND content_hash IS NOT NULL AND jsonb_typeof(payload)='object' AND octet_length(payload::text)<=1000000) OR (deleted_at IS NOT NULL AND payload IS NULL AND content_hash IS NULL))
);
CREATE TABLE IF NOT EXISTS qcloud.saved_game_versions (
 owner_id text NOT NULL, game_id text NOT NULL, revision integer NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,game_id,revision),
 FOREIGN KEY(owner_id,game_id) REFERENCES qcloud.saved_games(owner_id,game_id) ON DELETE CASCADE
);
CREATE OR REPLACE FUNCTION qcloud.put_game(p_owner text, p_id text, p_base integer, p_payload jsonb, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'qcloud'
AS $function$
DECLARE oldrow qcloud.saved_games%ROWTYPE; next_rev integer; total_bytes bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner,0));
 SELECT * INTO oldrow FROM qcloud.saved_games WHERE owner_id=p_owner AND game_id=p_id;
 IF FOUND THEN
  IF oldrow.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('status','deleted','revision',oldrow.revision); END IF;
  IF oldrow.content_hash=p_hash AND oldrow.payload=p_payload THEN RETURN jsonb_build_object('status','unchanged','revision',oldrow.revision); END IF;
  IF oldrow.revision<>p_base THEN RETURN jsonb_build_object('status','conflict','revision',oldrow.revision); END IF;
 ELSE
  IF p_base<>0 THEN RETURN jsonb_build_object('status','conflict','revision',0); END IF;
  IF (SELECT count(*) FROM qcloud.saved_games WHERE owner_id=p_owner)>=500 THEN RETURN jsonb_build_object('status','limit'); END IF;
 END IF;
 SELECT coalesce(sum(octet_length(payload::text)),0) INTO total_bytes FROM qcloud.saved_games WHERE owner_id=p_owner AND game_id<>p_id;
 IF total_bytes+octet_length(p_payload::text)>5000000 THEN RETURN jsonb_build_object('status','limit'); END IF;
 IF oldrow.revision IS NULL THEN
  INSERT INTO qcloud.saved_games(owner_id,game_id,payload,revision,content_hash) VALUES(p_owner,p_id,p_payload,1,p_hash); next_rev:=1;
 ELSE
  INSERT INTO qcloud.saved_game_versions(owner_id,game_id,revision,payload) VALUES(p_owner,p_id,oldrow.revision,oldrow.payload);
  next_rev:=oldrow.revision+1;
  UPDATE qcloud.saved_games SET payload=p_payload,revision=next_rev,content_hash=p_hash,updated_at=now() WHERE owner_id=p_owner AND game_id=p_id;
  DELETE FROM qcloud.saved_game_versions WHERE owner_id=p_owner AND game_id=p_id AND revision<next_rev-3;
 END IF;
 RETURN jsonb_build_object('status','saved','revision',next_rev);
END $function$;

CREATE OR REPLACE FUNCTION qcloud.remove_games(p_owner text, p_id text, p_base integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'qcloud'
AS $function$
DECLARE oldrow qcloud.saved_games%ROWTYPE; n integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner,0));
 IF p_id IS NOT NULL THEN
  SELECT * INTO oldrow FROM qcloud.saved_games WHERE owner_id=p_owner AND game_id=p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  IF oldrow.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('status','deleted','revision',oldrow.revision); END IF;
  IF oldrow.revision<>p_base THEN RETURN jsonb_build_object('status','conflict','revision',oldrow.revision); END IF;
 END IF;
 DELETE FROM qcloud.saved_game_versions WHERE owner_id=p_owner AND (p_id IS NULL OR game_id=p_id);
 UPDATE qcloud.saved_games SET payload=NULL,content_hash=NULL,revision=revision+1,deleted_at=now(),updated_at=now()
 WHERE owner_id=p_owner AND deleted_at IS NULL AND (p_id IS NULL OR game_id=p_id);
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_object('status','deleted','count',n,'revision',CASE WHEN p_id IS NULL THEN NULL ELSE oldrow.revision+1 END);
END $function$;
