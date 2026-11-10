-- ORBICA — reentry prediction history.
--
-- `reentries` is rebuilt from scratch on every intel run, so it only ever holds
-- the latest estimate. To score Orbica's reentry predictions against what
-- actually happened (satellites.reentry_date, from the SATCAT), we need what we
-- predicted *before* each object came down. This table keeps one prediction per
-- object per UTC day and is never truncated.
--
-- Only imminent/decaying objects are kept (est. reentry within ~100 days):
-- about 100 rows a day, a few MB a year. "low" objects (months to years out)
-- are re-predicted daily anyway and get rows once they start decaying.

CREATE TABLE IF NOT EXISTS reentry_predictions (
    satellite_id       UUID NOT NULL REFERENCES satellites(id) ON DELETE CASCADE,
    predicted_on       DATE NOT NULL,          -- UTC day the prediction was made
    perigee_km         NUMERIC(10,2),
    apogee_km          NUMERIC(10,2),
    status             VARCHAR(16),            -- imminent | decaying
    est_days           NUMERIC(8,2),           -- days to reentry, as estimated
    tle_epoch          TIMESTAMPTZ,            -- epoch of the TLE the estimate used
    predicted_decay_at TIMESTAMPTZ,            -- tle_epoch + est_days
    computed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (satellite_id, predicted_on)
);
CREATE INDEX IF NOT EXISTS idx_reentry_predictions_day ON reentry_predictions(predicted_on);

-- Same posture as every other table: RLS on, no anon grants. The site reads
-- through SECURITY DEFINER RPCs only.
ALTER TABLE reentry_predictions ENABLE ROW LEVEL SECURITY;
