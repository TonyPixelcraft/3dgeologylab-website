-- Optional Cloudflare D1 schema for /api/telemetry (3DGLAcademy anonymized study metrics)
-- Apply via Wrangler:
--   npx wrangler d1 execute geology_telemetry --remote --file=./functions/api/schema.sql

CREATE TABLE IF NOT EXISTS telemetry_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    anonymous_student_id TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'study',
    lang TEXT NOT NULL DEFAULT 'ro',
    app_version TEXT NOT NULL DEFAULT '4.3.0',
    research_gate_enabled INTEGER NOT NULL DEFAULT 1,
    active_time_on_task_ms INTEGER NOT NULL DEFAULT 0,
    view_switch_2d_3d_count INTEGER NOT NULL DEFAULT 0,
    delta_theta_deg REAL,
    delta_z_m REAL,
    sus_score REAL,
    received_at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    cohort TEXT,
    user_role TEXT,
    path_taken TEXT,
    variant_seed INTEGER,
    pre_score REAL,
    post_score REAL,
    delta_score REAL,
    normalized_gain REAL,
    c1_pre REAL,
    c1_post REAL,
    c2_pre REAL,
    c2_post REAL,
    c3_pre REAL,
    c3_post REAL,
    c4_pre REAL,
    c4_post REAL,
    c5_pre REAL,
    c5_post REAL,
    c6_pre REAL,
    c6_post REAL,
    gdpr_lab_research INTEGER,
    gdpr_open_publish INTEGER,
    resume_count INTEGER
);

CREATE INDEX IF NOT EXISTS idx_telemetry_student_id ON telemetry_sessions(anonymous_student_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_received_at ON telemetry_sessions(received_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_cohort ON telemetry_sessions(cohort);

CREATE TABLE IF NOT EXISTS feedback_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT DEFAULT (datetime('now')),
    tab TEXT,
    chips TEXT,
    message TEXT,
    rating INTEGER,
    contributor_name TEXT,
    contributor_role TEXT,
    credit_consent INTEGER DEFAULT 0,
    active_module TEXT,
    lang TEXT,
    state_json TEXT,
    screenshot_data_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback_reports(created_at);
