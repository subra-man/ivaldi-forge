# syntax=docker/dockerfile:1

FROM rust:1.85-slim AS builder

WORKDIR /build

COPY Cargo.toml ./
COPY src ./src

RUN cargo build --release

FROM debian:bookworm-slim AS runtime

RUN groupadd --gid 10001 appgroup \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin appuser

COPY --from=builder /build/target/release/ivaldi-rust /usr/local/bin/ivaldi-rust

ENV PORT=8080 \
    HOST=0.0.0.0

USER 10001:10001
WORKDIR /app

EXPOSE 8080

CMD ["/usr/local/bin/ivaldi-rust"]
