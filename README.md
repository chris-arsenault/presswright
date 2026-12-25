# Presswright

React and Vite proof review, Rust HTTP and MCP service, shared TypeScript composition for the browser and headless Node workers. An installation starts with an empty publication list. PostgreSQL is required. No publication is bundled, auto-imported, or selected by a global default.

## Local development

Use a dedicated PostgreSQL 16 database, Node 24 with npm, stable Rust supporting edition 2024, and OpenSSL development libraries. Set DATABASE_URL in the process environment. Do not put credentials in the repository. For example, from an account with a local PostgreSQL server and permission to create development databases, run the following.

```sh
createdb presswright
export DATABASE_URL="postgresql://localhost/presswright?sslmode=disable"
npm ci
npm run build
PRESS_MIGRATE=1 cargo run
```

Local authentication follows the configured PostgreSQL credentials. After creating the schema, cargo run is sufficient. Use http://127.0.0.1:3610 and connect a Streamable HTTP MCP client to http://127.0.0.1:3610/mcp. npm run dev starts Vite with an API proxy. Run from the project root. Node is required for headless work even with the frontend prebuilt.

Local mode binds to loopback and assumes a trusted development machine. Hosted mode requires the gateway described below. One installation is a shared studio for its authorized editors.

## Database and content boundary

For RDS provision an application database and role. Supply DATABASE_URL through runtime configuration, use a DNS endpoint and set PGSSLROOTCERT to the absolute path of the RDS CA bundle. Non-loopback connections require TLS with server certificate verification. The connector supports require mode. Run db/migrations/002.sql and 003.sql in order with the migration role before starting the application. Migration 001 is a legacy prototype table. The application ignores that unscoped table because it cannot safely infer which publication owns those revisions. No AWS infrastructure or credentials are included.

* pw_publications stores publication identity and the active revision pointer.
* pw_sources stores immutable versioned manuscript snapshots keyed by publication and source stamp.
* pw_revisions binds an edition state to an exact source snapshot. State includes volume order, templates, overrides, pending source proposals, review threads and history. Edits check the head and save atomically.
* pw_assets tracks publication-scoped artwork, proxies and custom fonts. pw_proofs tracks generated output by revision. Binary data can live in PostgreSQL or private S3. The worker uses a private temporary directory for the selected assets and output and removes it when the job completes. Static defaults include only product fonts and the PDF conversion character map.

Keep source packages, external assets, test databases and generated publications outside the project root. Never copy them to public, dist, Git or a source archive. Run git archive HEAD for a source-only deliverable. The test suite generates transient values without reading or writing a manuscript.

## Operating the studio

The library accepts a supplied JSON package, or a Yarnomancy edition ID when a bridge is configured. Agents can call create_publication with package or edition. This is an explicit user operation. Every subsequent tool call uses the returned publication ID. Call studio without arguments to discover available publications, then studio with publication to inspect the current revision. Open the edition to read proofs, rearrange works, choose artwork or leave directions for an agent.

Package contract

| Field | Type and meaning |
| --- | --- |
| title, sha | Required nonempty display name and immutable source version key |
| volumes | Optional array of display names, one for each order |
| orders | Array of nonempty arrays of unique occurrence keys. Include each occurrence exactly once |
| docs | Object keyed by occurrence. Each document has title and parts. Optional kind and group control navigation and style selection |
| parts | Ordered array of objects with unique string id and body. Preserve the original binding metadata for editorial synchronization |
| structure, form | Optional document properties. Use flow for a parent narrative that can be interrupted, verse for lineated work, notice for display headings |
| notes | Optional array of objects with id, anchor and text |
| art, slots | Optional artwork IDs and placement objects. First slot represents the opener. Later slots include id, asset, anchor, caption |
| images, sizes | Optional asset manifest keyed by ID and pixel dimensions keyed by ID as width and height pairs |
| fonts | Optional ordered array of licensed TTF or OTF filenames. Custom fonts follow the built-in faces |

Upload media as raw bytes with PUT /media/{publication}/{variant}/{asset}. Use art or proxy and the correct image/png, image/jpeg or image/webp content type. Fonts use variant font and font/ttf or font/otf. Assets are immutable within a publication. Use a distinct asset ID for a replacement. Upload declared fonts before opening that publication. The inspector supports uploading additional candidates. No remote URL is fetched from an imported package. File requests are limited to 48 MB each. For externally supplied layouts, verify font licensing and image rights.

## Book editing

Use Storyboard to move works and Pages to inspect a contact sheet of actual physical leaves. In Proof, the layers button switches between one work and continuous reading. Select a printed page number to jump. Click a passage or frame to identify it, or drag across a region to pin a direction for the agent. Comments, replies and proof evidence never print. Open comments shows the edition queue.

Adjust can designate a work as a flow, which permits inserting other documents after a selected paragraph. Insertion changes only print order. Changing the source manuscript requires the separate proposal path. Production can split a volume at the current work, join volumes, generate contents and a title or term index, set binding allowance and pad signatures. Cover recipes are indexed by volume position. Check them when rearranging volumes.

Composition runs in a TypeScript worker in the browser and Node for unattended jobs. Both use the same glyph metrics, page map and drawing commands. The browser caches fragments. The backend waits for the worker to identify required artwork before reading the corresponding assets from the database. Agents can also compare before and after views without committing a change. See AGENTS.md for the editing sequence.

### Reviewing a layout change

In History, choose Try another layout. The draft retains its own design changes while comments remain shared. Use Storyboard to move works, Adjust to try continuous page starts, and History to compare before applying. Page changes distinguish different marks on a page from renumbering alone. If another editor changed the active layout, rebase and inspect it again. Undo and redo retain the discussion and source proposals.

In isolated view, neighboring works on a shared leaf remain visible at reduced opacity. The neighboring ink prints at full strength on shared leaves. Paper tint is a proof setting unless Print paper tint is selected. In Art, use Frame contour for a polygon, an oval or a trace of the crop's alpha channel. The saved path follows the frame through image substitutions. Wrap uses the widest safe interval for each line. Recheck a traced shape after reframing. In Adjust, select a passage to add print references or index terms. A reference reserves a line and resolves its target after pagination.

Preflight distinguishes binding coverage from print readiness. A note with an unresolved anchor appears provisionally and needs inspection. Missing image bindings remain flagged. Use the Art or Review inspector to choose an exact passage. The PDF/X path rejects these unresolved items. Successful placement does not certify image availability, print resolution or editorial correctness.

## Yarnomancy

Set YARN_ADAPTER to the absolute executable path of scripts/yarnomancy.py, YARN_API to the authenticated upstream API base ending in /api, and YARN_TOKEN to the authorized bearer token. Configure secrets at runtime. Use the library to select an edition. The bridge uses read_edition, preserving placement, page, passage and image IDs, full source parts and reader annotations. The default projection reads ordered pages as one volume. Split and customize in Presswright. A curated package operation can be supplied through YARN_EXPORT_OP for a book-specific arrangement, alternatives or content forms. The bridge does not evaluate game branching or infer a print narrative from arbitrary interactive state.

Fetch originals for a work from the Art inspector or call fetch_art for a referenced asset. The adapter accepts binary assets and signed S3 responses. The UI and renderer read only Presswright's stored media. For large installations, load lower-resolution proxies using the media route.

Use preview_copyfit to inspect a wording change, stage_copyfit to record it and sync_manuscript with action push to submit it explicitly. The adapter checks source identity, head, complete original part and frozen status, calls revise_passage and reads back the result. Inspect upstream state before retrying an interrupted submission. Use action pull to advance a linked source. Compare an offline package with refresh_package, then set preview false to accept. Review detached bindings in Production. Documents may supply lineage records with from and to passage IDs. One-to-one identical passages migrate local overrides. Ambiguous splits and merges require review. The original proof remains available on its thread.

## Production

Use preflight for missing art, low resolution after crop, missing glyphs, incomplete review and geometry findings. The Production screen submits jobs to pw_jobs. The server claims jobs with SKIP LOCKED, pins the edition revision, and retains the resulting bytes and checksum. One consumer runs per server. A job has a 30 minute time limit. Unfinished leases become eligible for recovery after 32 minutes. Large books still need disk and memory sizing because the PDF and PostgreSQL output value are assembled in memory. Keep original output files for exact reproduction.

Install Ghostscript with PDFX_def.ps for PDF/X-4 and PDF/X-1a. Set PRESS_PDFX to the definition file and PRESS_ICC to the supplier's CMYK profile. Defaults target Debian Ghostscript 10.05.1 and its generic profile. The bundled Identity-H character map is required. Validate output independently against the supplier specification. Supply the spine width in points to create a separate wraparound cover. Masks default to black. A configured spot name produces a Separation color space and an overprinting vector plate. Set PRESS_ICC to enable output soft proofing. Process separations use Ghostscript tiffsep. Optional inkLimit tests peak process coverage at 96 dpi.

IDML handoff includes spreads, positioned line frames, text stories, process swatches and embedded rendered images. Test in InDesign before relying on it. Install the corresponding licensed fonts. Archive output contains the full manuscript snapshot, edition state, diagnostics, selected output assets, permitted custom fonts and a checksum manifest. Handle archives as private content. The proofing engine targets Latin-script books. Advanced type uses positioned vector outlines with a searchable text layer in the PDF. Test the exact font and language before production. Bidirectional paragraphs and complex-script line breaking are outside this implementation. The handoff format bundles editable IDML with linked renditions, font requirements, a reference PDF and a conversion report. Custom font binaries require explicit redistribution permission.

## Hosted Ahara configuration

The hosted target is a long-running container behind a private HTTPS ingress. This keeps the renderer, print utilities and background job consumer available across requests. Build with docker build -t presswright . and publish only port 3611 to the ingress. Keep port 3610 private to the process namespace. The included gateway supplies runtime configuration and verifies bearer tokens. Register the exact origin with a trailing slash as an Ahara web client login and logout redirect.

* Set APP_BASE_URL to the HTTPS origin without a trailing slash. Configure AUTH_ISSUER, AUTH_DOMAIN (hostname only), COGNITO_CLIENT_ID and PRESS_ACCOUNTS (comma-separated permitted subject IDs). Use the shared Cognito web client with authorization code and PKCE.
* For hosted MCP bearer authentication provide AGENT_ISSUER and AGENT_JWKS. Audience is the exact origin followed by /mcp. Include the permitted subjects in PRESS_ACCOUNTS. The gateway advertises protected resource metadata. API-key exchange must be supplied by the platform if used.
* Provide DATABASE_URL and a mounted PGSSLROOTCERT. Apply schema migrations through the platform. The project descriptor and rollback SQL are included. No cloud registrations, DNS, networking, certificate or RDS changes are applied by a local build.
* Supply the adapter and printer variables above if needed. Use private temporary storage sized for selected originals and output. Do not bake credentials or publications into the image.

## Checks

Run npm test, npm run typecheck and cargo build --locked. With the service running, python3 scripts/smoke.py checks discovery. Pass an explicit publication UUID to the smoke script to create a proof in a disposable database.

For repeatable integration checks, start a separate disposable local instance and run PRESS_DISPOSABLE=1 npm run test:studio. This creates two random publications and generated test images in that database. It exercises the MCP endpoint, alternative layouts, shared leaves, undo and redo, review concurrency, crop restoration, design locks and PDF generation. No publication material is loaded from disk.


## Working through the design

See SPEC-COVERAGE.md for the implementation map and AGENTS.md for the agent contract. In Adjust, expand Page layers and use Check headless parity to compare the current page with the server. Drag a printed note while in Adjust to see the new exclusion and leader. Choose Place note to commit or Cancel to discard. Use Reading for an unmarked proof. In Art, use arrow keys inside the candidate strip, Enter to commit and Escape to cancel. The split preview compares the source crop and grade.

To use signed staging, set PRESS_STAGING_BUCKET in the gateway and supply the AWS region and runtime role. Grant get, put and delete for pending objects, expire abandoned objects, and allow GET and PUT with Content-Type from the exact web origin in bucket CORS. Successful transfers are ingested into the same publication asset store as local uploads. Asset payloads are capped at 48 MB. For remote packages the bridge accepts an authenticated response with manifest_url and sha256. It fetches the signed S3 object without forwarding upstream credentials.

For an extended disposable test, set PRESS_TEST_GS=1 and PRESS_ICC in both the server and test environment in addition to PRESS_DISPOSABLE=1. Use a test profile that permits the synthetic pages. This exercises both PDF/X job modes, raster inspection, separations, sampled coverage and the release record.

## Hosted storage and execution

Set PRESS_OBJECT_BUCKET identically on the API and worker for persistent private storage. Grant GetObject and PutObject on presswright/* and allow GET from the exact studio origin in CORS. Object keys include publication, kind and SHA-256. Internal reads verify the digest. Browser read URLs expire after 120 seconds. Without this setting new binaries use bytea. Existing inline rows remain readable. Apply migration 004 before use. Its rollback refuses to discard references until the bytes have been restored to PostgreSQL.

PRESS_STAGING_BUCKET is separate temporary transport for uploads and large browser requests and responses. Use a short expiry policy there only. Serve the studio with the gateway on the same origin. For a separately hosted static build supply the matching dist/config.js settings.

For an API-only Lambda image with an organization-pinned Lambda Web Adapter, build both images from the project root.

```sh
docker build -t presswright:runtime .
docker build -f Dockerfile.lambda --build-arg PRESS_IMAGE=presswright:runtime --build-arg ADAPTER_IMAGE="$PINNED_ADAPTER_IMAGE" -t presswright:api .
```

The wrapper sets PRESS_API_ONLY=1. Run the regular image separately with that flag unset for background jobs against the same RDS database and private objects. The adapter build and AWS environment have not been tested here.
