-- Let the weekly link-health job clear a dead image (the sync guard from
-- 37_entity_images.sql otherwise restores it). The job sets
--   SET LOCAL orbica.allow_clear = 'on'
-- in its transaction; Launch Library re-syncs still can't blank images.
CREATE OR REPLACE FUNCTION keep_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.image_url IS NULL AND OLD.image_url IS NOT NULL AND coalesce(current_setting('orbica.allow_clear', true), '') <> 'on' THEN
    NEW.image_url := OLD.image_url;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION keep_logo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.logo_url IS NULL AND OLD.logo_url IS NOT NULL AND coalesce(current_setting('orbica.allow_clear', true), '') <> 'on' THEN
    NEW.logo_url := OLD.logo_url;
  END IF;
  RETURN NEW;
END $$;
