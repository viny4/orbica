-- Gap filling with provenance (services/pipeline/src/seed/gaps.py):
--   gap_snapshots     weekly count of empty fields, for the trend in the report
--   field_provenance  where every filled-in value came from: Wikidata (item +
--                     property) or a Gemini-found source whose quoted sentence
--                     our code re-read on the page itself
--   content_drafts    AI-written text (descriptions) waiting for the operator's
--                     approval; never shown on the site until approved
-- Fillers only ever write empty fields; nothing existing is overwritten.
-- Rollback: DROP TABLE gap_snapshots, field_provenance, content_drafts;

CREATE TABLE IF NOT EXISTS gap_snapshots (
  taken_at   timestamptz NOT NULL DEFAULT now(),
  table_name text NOT NULL,
  field      text NOT NULL,
  missing    int NOT NULL,
  total      int NOT NULL,
  PRIMARY KEY (taken_at, table_name, field)
);

CREATE TABLE IF NOT EXISTS field_provenance (
  entity_type text NOT NULL,
  entity_id   uuid NOT NULL,
  field       text NOT NULL,
  value       text NOT NULL,
  method      text NOT NULL,          -- wikidata | gemini-verified
  source      text NOT NULL,          -- e.g. "Wikidata Q1234 · P2048", "nasa.gov"
  source_url  text,
  quote       text,                   -- the sentence on the source page that states the value
  filled_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id, field)
);

CREATE TABLE IF NOT EXISTS content_drafts (
  id          bigserial PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id   uuid NOT NULL,
  field       text NOT NULL,
  draft       text NOT NULL,
  based_on    text,                   -- the source text's URL
  model       text,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE (entity_type, entity_id, field, status)
);

ALTER TABLE gap_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_provenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_drafts ENABLE ROW LEVEL SECURITY;
