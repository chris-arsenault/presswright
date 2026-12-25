ALTER TABLE pw_assets ADD COLUMN IF NOT EXISTS object_key text;
ALTER TABLE pw_proofs ADD COLUMN IF NOT EXISTS object_key text;
CREATE UNIQUE INDEX IF NOT EXISTS pw_job_operations ON pw_jobs(publication,(request->>'operationKey')) WHERE request->>'operationKey' IS NOT NULL;
