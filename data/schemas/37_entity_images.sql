-- Image provenance: where every filled-in image came from. The image job
-- (services/pipeline/src/seed/images.py) writes one row per entity it finds a
-- photo or logo for, and copies the URL onto the entity so every list and page
-- shows it. Pages read credit and licence from here (api_entity_image).
-- Sync guard: Launch Library has no image for these entities, and its
-- 6-hourly re-sync must not blank the ones found here.
-- Rollback: DROP TRIGGER keep_image ON rocket_vehicles; DROP TRIGGER keep_logo ON agencies;
--           DROP FUNCTION keep_image(), keep_logo(), api_entity_image(text, text); DROP TABLE entity_images;

CREATE TABLE IF NOT EXISTS entity_images (
  entity_type text NOT NULL,              -- rocket | agency
  entity_id   uuid NOT NULL,
  kind        text NOT NULL DEFAULT 'photo', -- photo | logo
  url         text NOT NULL,
  thumb_url   text,
  source      text NOT NULL,               -- Wikipedia / Wikimedia Commons | Launch Library 2
  source_url  text,                        -- the page the image was found on
  credit      text,
  license     text,
  width       int,
  height      int,
  match_note  text,                        -- why this image is the right one
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);
ALTER TABLE entity_images ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION keep_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.image_url IS NULL AND OLD.image_url IS NOT NULL THEN NEW.image_url := OLD.image_url; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS keep_image ON rocket_vehicles;
CREATE TRIGGER keep_image BEFORE UPDATE OF image_url ON rocket_vehicles FOR EACH ROW EXECUTE FUNCTION keep_image();

CREATE OR REPLACE FUNCTION keep_logo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.logo_url IS NULL AND OLD.logo_url IS NOT NULL THEN NEW.logo_url := OLD.logo_url; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS keep_logo ON agencies;
CREATE TRIGGER keep_logo BEFORE UPDATE OF logo_url ON agencies FOR EACH ROW EXECUTE FUNCTION keep_logo();

CREATE OR REPLACE FUNCTION public.api_entity_image(p_type text, p_id text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT row_to_json(t) FROM (
    SELECT url, thumb_url, source, source_url, credit, license, kind, verified_at
      FROM entity_images WHERE entity_type = p_type AND entity_id::text = p_id) t
$fn$;
REVOKE ALL ON FUNCTION public.api_entity_image(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_entity_image(text, text) TO anon;
NOTIFY pgrst, 'reload schema';
