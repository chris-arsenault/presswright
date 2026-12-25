# Presswright design review

This map follows the numbered HTML design sections. Each row identifies the behavior to check, the implementation and any material qualification. A file reference means code inspection. The test ledger at the end identifies executed scenarios. The design studies and publication material stay outside the product.

## 01–02  Brief and ownership

| Requirement | Implementation and check |
|---|---|
| Agent designs, reviewer directs | Start at studio, inspect an assignment, render a candidate and attach a proof to the discussion. The client drives the editing session. No autonomous agent wakes on comment submission. See src/main.rs. |
| Separate publication, source, edition and release | src/store.rs and db/migrations persist publication-scoped snapshots, revisions, assets and outputs. One active print edition per publication. Create a second publication for independent editions. |
| Multiple volumes and distinct print order | web/volume.ts paginates each order. src/edition.rs verifies complete occurrence membership and validates insertion parents. No print change silently mutates the source. |
| Explicit source authority | scripts/yarnomancy.py preserves full passage objects for checked updates. Legacy inventory reconciliation belongs upstream. Pending artwork, order and annotation requests have no automatic canonical side effects. |
| No bundled manuscript | The application opens empty. All tests generate their own data. No external corpus is needed to run them. |

## 03–04  Workbench and arrangement

| Requirement | Implementation and check |
|---|---|
| Publication, volume, work, spread, object | web/App.tsx provides publication selection, collapsible groups, filtered navigation, storyboard, physical pages and a contextual inspector. The work navigator shows art, note and diagnostic totals. |
| Focus with neighbors | web/volume.ts isolates the owner while preserving neighboring ink, page parity and shared footnote reserve. The renderer dims neighbors in isolated proofs. The full leaf prints. |
| Comments and original proof | Select text, an object or a region. A committed document finding retains a rendered original. Read replies and compare the current target with that original after a move. Reading mode hides selection. |
| Keyboard and accessible text | Outline uses actual passage text. Reordering buttons, numeric controls and filmstrip navigation supplement pointer interaction. The copy-fit input uses native selection and composition events. |
| Move a set or embed at a passage | Select storyboard works and move before a target or to the end. insertAfter splits the parent's printed view. The source remains continuous. A mounted passage can move independently of reading order. |
| Compare and restore | src/alternatives.rs and worker/impact.ts preserve saved alternatives, rebase and acceptance, bounded layout undo and redo, and classification of pagination, ink and furniture changes. History also restores one occurrence. |
| Constraints | Page budgets, continuous starts, fresh pages, recto and verso, grouped layers, protected text, design locks, physical page checks and approval state are distinct. Impossible layouts produce findings. Page locks guard output and can reserve padding. They do not silently fit or shrink text. |

## 05–07  Design, pictures and notes

| Requirement | Implementation and check |
|---|---|
| Literary forms | web/engine.ts preserves explicit verse lines, hanging continuations, emphasis and keeps. Headings and postings have separate treatment. Mount individual postings by sourcePart in grouped layers. |
| Reuse without copying source | web/templates.ts promotes source references into positional regions. Instantiate against the next document, collapse optional regions and report required gaps. web/Inheritance.tsx previews scope and resets fields. |
| Containers | Nested coordinates, ordering, rotation, horizontal scale, clipping, flexible children, content height, backgrounds, borders, gradient and overflow checks share the page model. web/geometry.ts handles inverse picking. |
| Type | Uploaded faces, specimen shaping, coverage, OpenType switches, variation axes and permission checks live in web/typography.ts and worker/run.ts. The engine supports paragraph styles, columns, tabs, spacing, grid, indents, drop caps, last-line policy, keeps and English hyphenation. Grapheme adjustments include size, kern, stroke, fill, baseline, scale and angle. |
| Stock and ink | Stock tint and binding overlays are for inspection. Paper floods require explicit printPaper. Printed artwork, gradients, layers and rules are separate operations. |
| Candidates | Slot defaults and per-candidate recipes survive swaps. Filmstrip arrows audition, Enter commits and Escape cancels. Favorites, comparison sheets, saved-spread comparison and source/adjusted split are available. Registered derivatives keep candidate identity. |
| Placement | Lead art supports blocks, floats, inner and outer sides, margin, inset, plate, bleed, background and crossover. Inline slots accept anchored blocks, plates and floats. Contour editor, alpha tracing and per-edge clearance control exclusion. Each baseline chooses a continuous readable interval. |
| Treatment | web/geometry.ts and web/engine.ts implement crop, flip, rotation, exposure, temperature, tint, shadows, highlights, curves, local dodge and burn, contrast, saturation, hue, sharpening and opacity. Browser proxies have a byte budget. Jobs request selected originals. |
| Historian commentary | Inline interruptions, exclusion insets, free placement, margins, facing leaves, overlays, footnotes and document endnotes have separate geometry. Ordered fallback avoids retrying a mode. The inspector controls leaders, panels, pinning and continuation. A drag in Adjust previews before commit. |
| Compendium choices | rank_templates composes candidates in context, checks required slots and reports page and neighbor effects. An editor supplies prominence. A score cannot establish visual merit. |
| Navigation | Running matter, repeated headings, TOC, typed locators, aliases, index terms, illustrations and cross-volume folios derive from the composed order. Broken targets are explicit findings. |

## 08–11  Runtime, composition, sync and agent editing

| Requirement | Implementation and check |
|---|---|
| Shared engine | React and Vite host a Web Worker. Node imports the same TypeScript layout functions. TanStack Query handles repeat reads and Zustand holds group and batch selections. Rust dispatches HTTP and MCP operations. |
| Storage and host | PostgreSQL holds authoritative state. The gateway uses Cognito and separate MCP audience validation. Signed S3 staging and persistent private objects are independently configurable. Dockerfile.lambda wraps the API for Lambda. The worker needs a running container. Rust retains tokio-postgres in place of the proposed SQLx driver. |
| Geometry and incremental layout | Page owners, part mapping, local indices, resolved glyphs, transforms and physical folios are shared inputs to canvas and PDF. Fragments cache against source, layout, parity and incoming reserve. The parity action compares quantized drawing operations. |
| Import and refresh | Validate structure, IDs and membership before storage. Preview changed works, invalidated approvals, unresolved bindings and physical impact. Guard acceptance by source stamp. History retains the previous snapshot. |
| Migration | Stable IDs and explicit identical one-to-one lineage migrate designs. Unique quotes can migrate comment targets. Ambiguous bindings remain reviewable. Arbitrary split/merge overrides are not inferred. |
| Copy fit | Preview affected occurrences, stage a proposal, compare the full source object and head, issue revise_passage and verify the returned text. Proposal identity persists in PostgreSQL. A retry checks upstream before writing. |
| Agent inbox | studio, read_assignment and read_review_findings support discovery. Filter by publication, volume, work, round, status or finding. Replies require the latest token. Open, ready, resolved and rejected remain distinct. Author, timestamp, proof and change references stay outside the printed stream. |
| Agent edits | AGENTS.md lists named tools, equivalent atomic patches, declared scope, operation keys and saved alternatives. Approval evidence references the reviewed revision. Production issues remain independently visible. |

## 12–13  Production and acceptance

| Requirement | Implementation and check |
|---|---|
| Supplier settings | Trim, edge bleed, gutter, safety, stock, binding, increments, PPI thresholds, rules, requested crop marks and sampled ink limits are configurable. Cover geometry includes boards, spine, hinges, turn-ins and flaps. Endpapers are a separate output. |
| Preflight | worker/run.ts checks binding coverage, required images, notes, PPI on both axes, protected areas, geometry, missing glyphs, font embedding, orphan anchors and references. Issues carry error or review severity. |
| Print | Shared drawing operations feed proof PDF, Ghostscript PDF/X-4 and PDF/X-1a, named overprinting vector masks and proof images. inspect_output rasterizes completed PDFs in color, grayscale, profile proof and separation modes. Ink sampling is a screening check at 96 dpi. |
| Handoff | worker/idml.ts emits a master, individual editable line stories, styles, swatches, transforms and art. The handoff bundle includes links, permitted fonts, reference PDF and conversion warnings. Complex effects may differ in InDesign. |
| Archive and release | Jobs retain pinned outputs, profile and content hashes. freeze_release checks complete whole-volume jobs at a common revision, covers, requested plates, endpapers and open reviews. Evidence is supplied by the operator. The private archive includes source and edition state. |
| External decisions | Printer selection, production approvals, physical samples, cloud registration, live upstream writes and independent certification are outside this local build. |

## Evidence

- scripts/test.ts exercises shared pages, insertion, note anchoring, references after reorder, OpenType, contour geometry, columns, tab stops, emphasis, transformed frames, crossover crops, grading, continuation, template binding and cover dimensions.
- scripts/studio-test.ts drives real MCP calls against disposable PostgreSQL. It exercises inheritance locks, alternatives, thread concurrency, undo/redo, five image candidates, stored proofs, retry behavior, lineage, handoff contents and source impact. The optional Ghostscript path checks both print formats, ink sampling, rasterization, process separations and a two-volume release.
- Chromium was used on the locally built application to open a disposable publication, switch editing and production surfaces and compare one page with headless composition. This is a smoke test. It does not establish visual quality for a complete book.
- Actual commissioned content and licensed fonts are absent from these tests. The hosted S3 transfer and live upstream behavior require the corresponding connected services.
- Private storage round-tripped bytes against a local S3 stand-in. The Lambda image and live AWS configuration were not exercised.
