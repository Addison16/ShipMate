# syntax=docker/dockerfile:1.7
# Debian 13: Docker Sandboxes' helper programs (install-sbx) need glibc 2.39 or newer.
FROM node:22-trixie-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile
RUN pnpm -r build
RUN pnpm --filter @shipmate/server --prod deploy --legacy /out/server

FROM base AS runtime
LABEL org.opencontainers.image.licenses="Apache-2.0"
# git for the Shipyard, python3/pipx for uvx-based MCP servers, docker CLI (no daemon) for sandboxes,
# Chromium for the browser MCP server, and Postgres for installs that don't point DATABASE_URL
# elsewhere (docker/entrypoint.sh).
# The bundled Postgres major is pinned: a new major can't open an older one's files.
ENV PG_MAJOR=17
# The postgres account's IDs are pinned (created before any package can claim them): the
# database files in /data/postgres belong to them, and they shifted between releases when a
# package added its own account first. 101:103 is what v0.3.1 got.
RUN groupadd --system --gid 103 postgres \
    && useradd --system --uid 101 --gid postgres --home-dir /var/lib/postgresql \
      --shell /bin/bash --comment "PostgreSQL administrator" postgres \
    && mkdir -p /etc/postgresql-common/createcluster.d \
    && echo "create_main_cluster = false" > /etc/postgresql-common/createcluster.d/shipmate.conf \
    && apt-get update && apt-get install -y --no-install-recommends \
      git ripgrep ca-certificates curl gnupg python3 python3-yaml python3-pip pipx \
      chromium fonts-liberation dbus-daemon \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable" > /etc/apt/sources.list.d/docker.list \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /etc/apt/keyrings/postgresql.asc \
    && echo "deb [signed-by=/etc/apt/keyrings/postgresql.asc] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update && apt-get install -y --no-install-recommends docker-ce-cli postgresql-$PG_MAJOR \
    && PIPX_HOME=/opt/pipx PIPX_BIN_DIR=/usr/local/bin pipx install uv \
    && rm -rf /var/lib/apt/lists/* \
    && test "$(id -u postgres):$(id -g postgres)" = "101:103"
# Official Claude Code, Codex and Gemini CLIs, unmodified, for the subscription and CLI engines
# (users sign in themselves).
RUN npm install -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli
# Docker blocks the user namespaces Codex's own sandbox needs, so Shipmate runs Codex as this
# unprivileged user instead, kept out of Shipmate's data by file permissions
# (apps/server/src/codex-run.ts). Fixed IDs, so its files keep their owner across updates.
RUN groupadd --gid 1500 shipmate-cli \
    && useradd --uid 1500 --gid 1500 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin shipmate-cli
ENV SHIPMATE_CLI_UID=1500 SHIPMATE_CLI_GID=1500
# The Assistant's shell commands (full access) run as a second unprivileged user, so they can't
# read Codex's sign-in, which belongs to the user above (apps/server/src/limited-shell.ts).
RUN groupadd --gid 1501 shipmate-shell \
    && useradd --uid 1501 --gid 1501 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin shipmate-shell
ENV SHIPMATE_SHELL_UID=1501 SHIPMATE_SHELL_GID=1501
# Check the same PATH and permissions used by the assistant's shell.
USER shipmate-shell
RUN printf 'function renderUI() {}\n' | rg -n 'function renderUI|function renderTraining'
USER root
# The official Cursor CLI is ~560 MB, so it is not baked in: `install-cursor` downloads it into
# /data/cursor/cli on demand (docker/install-cursor.sh).
COPY --chmod=0755 docker/install-cursor.sh /usr/local/bin/install-cursor
# Docker Sandboxes (sbx, microVM sandboxes) is optional and ~350 MB unpacked: `install-sbx` downloads
# Docker's official package into /data/sbx (docker/install-sbx.sh). Experimental here.
COPY --chmod=0755 docker/install-sbx.sh /usr/local/bin/install-sbx
COPY --from=build /out/server /app
# Make just the locked YAML parser available to require("yaml") outside /app.
# Check skill validation tools offline as both restricted users, away from the app's dependencies.
RUN --network=none <<'SH'
set -eu
mkdir -p /usr/local/lib/node
ln -s /app/node_modules/yaml /usr/local/lib/node/yaml
cd /tmp
for account in shipmate-shell shipmate-cli; do
  runuser -u "$account" -- python3 -I -c 'import yaml; assert yaml.safe_load("name: sample") == {"name": "sample"}'
  runuser -u "$account" -- python3 -m pip --version
  runuser -u "$account" -- uv --version
  runuser -u "$account" -- uvx --version
  runuser -u "$account" -- node -e 'require("node:assert/strict").equal(require("yaml").parse("name: sample").name, "sample")'
done
SH
COPY --from=build /app/apps/web/dist /app/web
# The shipmate CLI (backup, restore, doctor) reuses the server's node_modules.
COPY --from=build /app/packages/cli/dist /app/cli
# Inside a running container (docker exec) it finds the bundled database by its socket.
RUN printf '#!/bin/sh\nif [ -z "$DATABASE_URL" ] && [ -S /run/postgresql/.s.PGSQL.5432 ]; then\n  export DATABASE_URL="postgres://shipmate@%%2Frun%%2Fpostgresql/shipmate"\nfi\nexec node /app/cli/index.js "$@"\n' > /usr/local/bin/shipmate && chmod +x /usr/local/bin/shipmate
COPY templates /app/templates
COPY deploy/hosts/shipmate-host.sh deploy/hosts/unraid-api.sh deploy/hosts/setup.sh deploy/hosts/shipmate-monitor.py /app/deploy/hosts/
ENV SHIPMATE_CONNECTORS_DIR=/app/deploy/hosts
COPY LICENSE NOTICE /app/
ENV NODE_ENV=production PORT=3000 SHIPMATE_DATA_DIR=/data WEB_DIST=/app/web TEMPLATES_DIR=/app/templates CLAUDE_CONFIG_DIR=/data/claude CODEX_HOME=/data/codex SHIPMATE_CURSOR_HOME=/data/cursor SHIPMATE_SBX_HOME=/data/sbx GEMINI_CLI_HOME=/data/gemini SHIPMATE_GEMINI_HOME=/data/gemini \
    SHIPMATE_BROWSER_PATH=/usr/bin/chromium
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS http://localhost:3000/healthz || exit 1
COPY docker/entrypoint.sh /usr/local/bin/shipmate-entrypoint
ENTRYPOINT ["shipmate-entrypoint"]
CMD ["node", "dist/main.js"]
