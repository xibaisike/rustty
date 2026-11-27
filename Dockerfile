FROM node:22-bookworm AS frontend-build

WORKDIR /work
RUN corepack enable && corepack prepare pnpm@12.15.0 --activate
COPY . .

RUN npm ci --prefix deps/monaco-editor --foreground-scripts
RUN pnpm --dir packages/ui-kit run build:monaco
RUN pnpm --dir packages/xterm-kit install --prod --frozen-lockfile
RUN pnpm --dir packages/app install --frozen-lockfile
RUN pnpm --dir packages/app run build:fresh

FROM rust:1-bookworm AS backend-build

WORKDIR /work
RUN apt-get update \
    && apt-get install --yes --no-install-recommends build-essential libssl-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*
COPY . .
RUN cargo build --locked --release --bin ttyd

FROM ubuntu:24.04 AS runtime

RUN apt-get update \
    && apt-get install --yes --no-install-recommends bash ca-certificates \
    && groupadd --system ttyx \
    && useradd --system --gid ttyx --create-home --home-dir /workspace --shell /usr/sbin/nologin ttyx \
    && mkdir -p /opt/ttyx/web \
    && rm -rf /var/lib/apt/lists/*

COPY --from=backend-build --chown=ttyx:ttyx /work/target/release/ttyd /usr/local/bin/ttyd
COPY --from=backend-build --chown=ttyx:ttyx /work/build-in/catalog /usr/local/bin/catalog
COPY --from=frontend-build --chown=ttyx:ttyx /work/packages/app/dist /opt/ttyx/web

USER ttyx
WORKDIR /workspace
EXPOSE 7681
ENTRYPOINT ["/usr/local/bin/ttyd"]
CMD ["--port", "7681", "--index", "/opt/ttyx/web/index.html", "--static-dir", "/opt/ttyx/web", "--file-root", "/workspace", "--cwd", "/workspace", "--", "/bin/bash"]
