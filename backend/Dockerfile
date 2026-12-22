# Build stage
FROM rust:1.85-bookworm AS builder

WORKDIR /app/backend
COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/crates ./crates
COPY backend/vendor ./vendor

RUN cargo build --release --workspace

# Runtime stage for core-api
FROM debian:bookworm-slim AS core-api

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/backend/target/release/core-api /usr/local/bin/core-api

EXPOSE 3001
CMD ["core-api"]

# Runtime stage for worker (includes ffmpeg for render_short_video)
FROM debian:bookworm-slim AS worker

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/backend/target/release/worker /usr/local/bin/worker

CMD ["worker"]
