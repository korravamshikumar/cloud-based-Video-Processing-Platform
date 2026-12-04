-- CloudClip job database schema (also created automatically by FastAPI on startup).
CREATE TABLE IF NOT EXISTS video_jobs (
    id VARCHAR(36) PRIMARY KEY,
    original_name VARCHAR(255) NOT NULL,
    input_path TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'queued',
    options_json TEXT NOT NULL DEFAULT '{}',
    output_path TEXT,
    thumbnail_path TEXT,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    size_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_video_jobs_status ON video_jobs(status);
