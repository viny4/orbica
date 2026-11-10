-- ORBICA — one-off: shrink sync_logs.details to match the new 100-name cap.
--
-- Before the cap, every TLE run logged each satellite it touched (~16k names,
-- ~70 KB per tle-active row) and sync_logs reached 77 MB, the largest table in
-- the database. This keeps the first 100 entries of every list (nested lists
-- included) and records the real length as <key>_total, which is the same
-- shape refresh.log_sync now writes. Idempotent: capped lists are left alone.
--
-- Space is only handed back to the disk by a rewrite; run afterwards, outside
-- a transaction:  VACUUM (FULL, ANALYZE) sync_logs;

CREATE OR REPLACE FUNCTION pg_temp.cap_item_lists(j jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
    k   text;
    v   jsonb;
    out jsonb := j;
BEGIN
    IF jsonb_typeof(j) IS DISTINCT FROM 'object' THEN
        RETURN j;
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(j) LOOP
        IF jsonb_typeof(v) = 'array' AND jsonb_array_length(v) > 100 THEN
            out := out || jsonb_build_object(
                k, (SELECT jsonb_agg(e ORDER BY i)
                      FROM jsonb_array_elements(v) WITH ORDINALITY AS t(e, i)
                     WHERE i <= 100),
                k || '_total', jsonb_array_length(v));
        ELSIF jsonb_typeof(v) = 'object' THEN
            out := out || jsonb_build_object(k, pg_temp.cap_item_lists(v));
        END IF;
    END LOOP;
    RETURN out;
END
$fn$;

UPDATE sync_logs
   SET details = pg_temp.cap_item_lists(details)
 WHERE pg_column_size(details) > 8192
   AND details IS DISTINCT FROM pg_temp.cap_item_lists(details);
