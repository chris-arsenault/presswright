# Presswright

React and Vite proof review, native serverless Rust HTTP/MCP Lambda, and shared TypeScript composition for the browser and headless Node.js Lambda worker. An installation starts with an empty publication list. PostgreSQL is required. No publication is bundled, auto-imported, or selected by a global default.

## Local development

Use Docker for local PostgreSQL 16 (`make db`), Node 24 with pnpm 10.29.3, and stable Rust supporting edition 2024. Do not put credentials in the repository.

```sh
pnpm install --frozen-lockfile
make dev
```

`make dev` starts local PostgreSQL on `127.0.0.1:55428`, builds the SPA (`dist/`) and worker bundle (`dist-worker/index.mjs` and `dist-worker/worker.zip`), builds the Rust server, and serves on `http://127.0.0.1:3610` with Streamable HTTP MCP at `http://127.0.0.1:3610/mcp`. `pnpm run dev` starts Vite with an API proxy.

## Database and content boundary

In Ahara, database creation, role provisioning, and migrations (`db/migrations/002.sql` through `004.sql`) are managed by `db-migrate` / the shared `run-migrations` CI action against the shared RDS PostgreSQL 16 instance with `VerifyFull` TLS using `certs/rds-global-bundle.pem`.

* `pw_publications` stores publication identity and the active revision pointer.
* `pw_sources` stores immutable versioned manuscript snapshots keyed by publication and source stamp.
* `pw_revisions` binds an edition state to an exact source snapshot. State includes volume order, templates, overrides, pending source proposals, review threads and history. Edits check the head and save atomically.
* `pw_assets` tracks publication-scoped artwork, proxies and custom fonts. `pw_proofs` tracks generated output by revision. In Lambda, binary data lives in the private S3 bucket (`ASSET_BUCKET`) with SHA-256 verification and 120-second presigned GET URLs. Locally without `ASSET_BUCKET`, binaries fall back to `bytea`. Static defaults include only product fonts and the PDF conversion character map.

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

## Hosted Ahara configuration (Native Serverless Lambda)

Presswright deploys purely serverlessly on Ahara with zero Fargate or persistent containers:

* **Frontend**: Static Vite SPA on S3 + CloudFront (`presswright.ahara.io`) via `ahara-tf-patterns/modules/website`.
* **API & MCP Lambda**: Native Rust `provided.al2023` Lambda (`target/lambda/presswright/bootstrap`) behind the shared ALB (`api.presswright.ahara.io`) and CloudFront edge via `ahara-tf-patterns/modules/alb-api` and `modules/edge`. ALB `jwt-validation` enforces Cognito web tokens, CIMD agent tokens (`/mcp`), and Ahara API keys.
* **Composition & Export Worker Lambda**: Native Node.js 24.x ZIP Lambda (`dist-worker/worker.zip`) via `ahara-tf-patterns/modules/lambda` (3008 MB memory, 4096 MB `/tmp`, 15-minute timeout). Synchronous layout/proof/preflight requests invoke it via `RequestResponse`; `queue_export` dispatches async `Event` invocations that update `pw_jobs` directly in RDS and store outputs in S3 (`ASSET_BUCKET`).
* **Yarnomancy integration**: Native Rust HTTP client (`YARN_API`, optional `YARN_TOKEN`) — no Python subprocess.

## Checks

Run `make ci` (composition tests, Rust unit tests, `cargo fmt`, `cargo clippy`, ESLint, TypeScript, and Terraform format checks). Build the Lambda artifact with `make lambda`.

For repeatable integration checks against disposable PostgreSQL, start local Postgres (`make db`), run the server, and execute `PRESS_DISPOSABLE=1 pnpm run test:studio`. No publication material is loaded from disk.
