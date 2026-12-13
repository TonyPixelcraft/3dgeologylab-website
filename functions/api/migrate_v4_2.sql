-- Migration for existing Cloudflare D1 `3dgl-telemetry` database (v4.2.0 analytical columns)
-- Run in Cloudflare Dashboard -> Storage & Databases -> D1 -> 3dgl-telemetry -> Console

ALTER TABLE telemetry_sessions ADD COLUMN cohort TEXT;
ALTER TABLE telemetry_sessions ADD COLUMN user_role TEXT;
ALTER TABLE telemetry_sessions ADD COLUMN path_taken TEXT;
ALTER TABLE telemetry_sessions ADD COLUMN variant_seed INTEGER;
ALTER TABLE telemetry_sessions ADD COLUMN pre_score REAL;
ALTER TABLE telemetry_sessions ADD COLUMN post_score REAL;
ALTER TABLE telemetry_sessions ADD COLUMN delta_score REAL;
ALTER TABLE telemetry_sessions ADD COLUMN normalized_gain REAL;
ALTER TABLE telemetry_sessions ADD COLUMN gdpr_lab_research INTEGER;
ALTER TABLE telemetry_sessions ADD COLUMN gdpr_open_publish INTEGER;
ALTER TABLE telemetry_sessions ADD COLUMN resume_count INTEGER;

CREATE INDEX IF NOT EXISTS idx_telemetry_cohort ON telemetry_sessions(cohort);
