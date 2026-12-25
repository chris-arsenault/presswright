# Presswright

Native serverless Ahara editorial proofing and print composition studio.

- **Runtime**: Rust `provided.al2023` API/MCP Lambda (`src/`) + Node.js 24.x ZIP worker Lambda (`worker/`, built to `dist-worker/worker.zip`) + static React/Vite SPA (`web/`, built to `dist/`). No Fargate or persistent servers.
- **Database**: Shared Ahara RDS PostgreSQL 16 (`db/migrations/`). Local dev uses `compose.yaml` (`make db`).
- **Storage**: Private S3 bucket (`ASSET_BUCKET`) for immutable publication assets, proofs, and short-lived `staging/` transfers.
- **Checks**: Run `make ci` before committing; `make lambda` builds the release Lambda bootstrap binary.
- **Editorial rules**: See `AGENTS.md` for MCP editing contracts and product/content separation rules.
