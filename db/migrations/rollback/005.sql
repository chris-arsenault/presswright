UPDATE pw_revisions r
SET state = COALESCE(r.state, '{}'::jsonb) || jsonb_build_object(
  'threads',
  COALESCE((
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'finding', t.finding,
      'id', t.doc_id,
      'status', t.status,
      'round', t.round,
      'target', t.target,
      'currentTarget', t.current_target,
      'originalProof', t.original_proof,
      'at', t.at_rev,
      'last', t.last_reply,
      'unresolved', t.unresolved,
      'replies', t.replies
    )) ORDER BY t.created_at DESC)
    FROM pw_threads t
    WHERE t.publication = r.publication
  ), '[]'::jsonb)
)
FROM pw_publications p
WHERE r.publication = p.id
  AND r.rev = p.head;

DROP TABLE IF EXISTS pw_receipts;
DROP TABLE IF EXISTS pw_threads;
ALTER TABLE pw_publications DROP COLUMN IF EXISTS state;
ALTER TABLE pw_publications DROP COLUMN IF EXISTS stamp;
