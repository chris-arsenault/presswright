.PHONY: dev db web worker server test check ci lambda deploy stop
.DEFAULT_GOAL := dev

node_modules/.modules.yaml: pnpm-lock.yaml package.json
	pnpm install --frozen-lockfile

web: node_modules/.modules.yaml
	pnpm run build

worker: node_modules/.modules.yaml
	pnpm run build:worker

server:
	cargo build --locked

db:
	docker compose up --wait -d db

BIND_ADDR ?= 127.0.0.1
PORT ?= 3610

dev: db web server
	@echo "Presswright on http://$(BIND_ADDR):$(PORT)"
	BIND_ADDR=$(BIND_ADDR) PORT=$(PORT) DATABASE_URL=postgres://postgres@127.0.0.1:55428/presswright target/debug/presswright

stop:
	docker compose down

test: web server
	pnpm test
	pnpm run test:verify
	cargo test --locked

check: test
	cargo fmt --check
	cargo clippy --locked --all-targets -- -D warnings -W clippy::cognitive_complexity
	pnpm exec eslint .
	pnpm exec tsc --noEmit
	terraform fmt -check -recursive infrastructure/terraform

ci: check

lambda:
	cargo lambda build --locked --release --bin presswright

deploy:
	scripts/deploy.sh
