-- Migration for Cloudflare D1 `3dgl-telemetry` database (v4.3.0 18-item / 6-construct telemetry)
-- Run in Cloudflare Dashboard -> Storage & Databases -> D1 -> 3dgl-telemetry -> Console

ALTER TABLE telemetry_sessions ADD COLUMN c1_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c1_post REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c2_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c2_post REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c3_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c3_post REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c4_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c4_post REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c5_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c5_post REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c6_pre REAL;
ALTER TABLE telemetry_sessions ADD COLUMN c6_post REAL;
