CREATE TABLE IF NOT EXISTS pw_publications (
  id text PRIMARY KEY, title text NOT NULL, head bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pw_sources (
  publication text REFERENCES pw_publications(id), stamp text NOT NULL,
  manuscript jsonb NOT NULL, PRIMARY KEY(publication, stamp)
);
CREATE TABLE IF NOT EXISTS pw_revisions (
  publication text NOT NULL, rev bigint NOT NULL, stamp text NOT NULL,
  state jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(publication, rev),
  FOREIGN KEY(publication,stamp) REFERENCES pw_sources(publication,stamp)
);
CREATE TABLE IF NOT EXISTS pw_assets (
  publication text REFERENCES pw_publications(id), asset text NOT NULL,
  variant text NOT NULL CHECK (variant IN ('proxy','art','font')),
  mime text NOT NULL, bytes bytea NOT NULL, PRIMARY KEY(publication,asset,variant)
);
CREATE TABLE IF NOT EXISTS pw_proofs (
  filename text PRIMARY KEY, publication text NOT NULL, rev bigint NOT NULL,
  bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(publication,rev) REFERENCES pw_revisions(publication,rev)
);
