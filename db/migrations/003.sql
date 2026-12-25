CREATE TABLE IF NOT EXISTS pw_jobs (
 id text PRIMARY KEY, publication text NOT NULL, rev bigint NOT NULL,
 request jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 started_at timestamptz, finished_at timestamptz,
 FOREIGN KEY(publication,rev) REFERENCES pw_revisions(publication,rev)
);
CREATE INDEX IF NOT EXISTS pw_queue ON pw_jobs(created_at) WHERE status='queued';
