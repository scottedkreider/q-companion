BEGIN;

CREATE SCHEMA IF NOT EXISTS q_companion;

CREATE TABLE IF NOT EXISTS q_companion.libraries (
  id uuid PRIMARY KEY,
  issuer text NOT NULL,
  subject text NOT NULL,
  pilot_slot boolean NOT NULL UNIQUE DEFAULT true CHECK (pilot_slot),
  UNIQUE (issuer, subject)
);

CREATE TABLE IF NOT EXISTS q_companion.archives (
  library_id uuid NOT NULL REFERENCES q_companion.libraries (id),
  id uuid NOT NULL,
  snapshot jsonb,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (library_id, id),
  CHECK ((snapshot IS NULL) = (deleted_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS archives_library_created ON q_companion.archives
  (library_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;

COMMIT;
