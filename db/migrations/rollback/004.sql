DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pw_assets WHERE object_key IS NOT NULL) OR EXISTS(SELECT 1 FROM pw_proofs WHERE object_key IS NOT NULL) THEN
 RAISE EXCEPTION 'Restore referenced objects to bytea before rollback';
 END IF;
END $$;
DROP INDEX IF EXISTS pw_job_operations;
ALTER TABLE pw_assets DROP COLUMN IF EXISTS object_key;
ALTER TABLE pw_proofs DROP COLUMN IF EXISTS object_key;
