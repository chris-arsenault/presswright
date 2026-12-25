FROM rust:1-trixie AS backend
WORKDIR /build
COPY Cargo.lock Cargo.toml ./
COPY db db
COPY src src
RUN cargo build --release --locked

FROM node:24-trixie-slim AS web
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY public public
COPY web web
RUN npm run build

FROM node:24-trixie-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ghostscript python3 && rm -rf /var/lib/apt/lists/*
COPY --from=backend /build/target/release/presswright ./presswright
COPY --from=web /app ./
COPY resources resources
COPY worker worker
COPY infrastructure infrastructure
COPY scripts/yarnomancy.py scripts/yarnomancy.py
USER node
ENV BIND_ADDR=0.0.0.0
EXPOSE 3611
CMD ["bash","infrastructure/start.sh"]
