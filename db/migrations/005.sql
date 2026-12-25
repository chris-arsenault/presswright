ALTER TABLE pw_publications ADD COLUMN IF NOT EXISTS stamp text;
ALTER TABLE pw_publications ADD COLUMN IF NOT EXISTS state jsonb;

UPDATE pw_publications p
SET stamp = r.stamp,
    state = r.state
FROM pw_revisions r
WHERE r.publication = p.id
  AND r.rev = p.head
  AND p.state IS NULL;

CREATE TABLE IF NOT EXISTS pw_threads (
  finding text PRIMARY KEY,
  publication text NOT NULL REFERENCES pw_publications(id) ON DELETE CASCADE,
  doc_id text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ready', 'resolved', 'rejected')),
  round text,
  target jsonb,
  current_target jsonb,
  original_proof text,
  at_rev bigint NOT NULL DEFAULT 0,
  last_reply text NOT NULL,
  unresolved text,
  replies jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pw_threads_pub_idx ON pw_threads(publication, created_at DESC);

CREATE TABLE IF NOT EXISTS pw_receipts (
  publication text NOT NULL REFERENCES pw_publications(id) ON DELETE CASCADE,
  token text NOT NULL,
  operation text NOT NULL,
  digest text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publication, token)
);
CREATE INDEX IF NOT EXISTS pw_receipts_pub_created ON pw_receipts(publication, created_at DESC);

INSERT INTO pw_threads (
  finding, publication, doc_id, status, round, target, current_target,
  original_proof, at_rev, last_reply, unresolved, replies
)
SELECT
  t->>'finding',
  p.id,
  COALESCE(t->>'id', ''),
  COALESCE(t->>'status', 'open'),
  t->>'round',
  t->'target',
  t->'currentTarget',
  t->>'originalProof',
  COALESCE((t->>'at')::bigint, 0),
  COALESCE(t->>'last', ''),
  t->>'unresolved',
  COALESCE(t->'replies', '[]'::jsonb)
FROM pw_publications p,
     LATERAL jsonb_array_elements(COALESCE(p.state->'threads', '[]'::jsonb)) AS t
WHERE t->>'finding' IS NOT NULL
ON CONFLICT (finding) DO NOTHING;

UPDATE pw_publications
SET state = state - 'threads' - 'receipts' - 'receiptOrder'
WHERE state IS NOT NULL;
