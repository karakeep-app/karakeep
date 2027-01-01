# syntax=docker/dockerfile:1.19
# 1.19 for COPY --exclude, so builds don't depend on the frontend bundled with
# the local Docker Engine.

# Tracks the latest Node.js 26 release so security fixes land on the next
# build. Pass --build-arg NODE_VERSION=<x.y.z> to pin an exact release.
ARG NODE_VERSION=26

################# Monolith Builder ##############
# Pinned by digest: a new image under the same tag would recompile monolith,
# which takes minutes, for the same version. Nothing else from it is shipped.
FROM rust:1-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d AS monolith_builder

# Pinned so that a new (or hijacked) crates.io release doesn't silently end up
# in the image. Bump deliberately: https://crates.io/crates/monolith
ARG MONOLITH_VERSION=2.11.7

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        libssl-dev \
        pkg-config \
    && rm -rf /var/lib/apt/lists/* \
    && cargo install monolith --version "${MONOLITH_VERSION}" --locked

################# Base Builder ##############
FROM node:${NODE_VERSION}-slim AS base

WORKDIR /app
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

# pnpm switches itself to the version pinned in package.json's packageManager.
RUN npm install -g pnpm@12

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        make \
        g++ \
        python3 \
        python3-pip \
    && rm -rf /var/lib/apt/lists/*

# Copy package files for dependency installation
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY apps/cli/package.json ./apps/cli/
COPY apps/mcp/package.json ./apps/mcp/
COPY apps/web/package.json ./apps/web/
COPY apps/workers/package.json ./apps/workers/
COPY packages/api/package.json ./packages/api/
COPY packages/db/package.json ./packages/db/
COPY packages/open-api/package.json ./packages/open-api/
COPY packages/plugins/package.json ./packages/plugins/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/shared-react/package.json ./packages/shared-react/
COPY packages/shared-server/package.json ./packages/shared-server/
COPY packages/shared/package.json ./packages/shared/
COPY packages/trpc/package.json ./packages/trpc/
COPY tooling/github/package.json ./tooling/github/
COPY tooling/oxlint/package.json ./tooling/oxlint/
COPY tooling/tailwind/package.json ./tooling/tailwind/
COPY tooling/typescript/package.json ./tooling/typescript/
COPY ./patches ./patches

ENV NEXT_TELEMETRY_DISABLED=1
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
# pnpm caches over 1GB of registry metadata, to check the lockfile against the
# trust policy. The mount keeps it out of the layer, which every build that
# compiles an app has to pull.
RUN --mount=type=cache,target=/root/.cache/pnpm pnpm install --frozen-lockfile

# `pnpm exec`/`pnpm run` first check node_modules against the workspace and
# install if they differ, which fails mid-way here (EXDEV across image layers).
# Fail instead: every workspace package that the stages below copy in must have
# its package.json copied above.
ENV pnpm_config_verify_deps_before_run=error

# Each app is built in its own stage so that images only build the apps they
# ship (e.g. the cli image doesn't compile the web app) and BuildKit can build
# them in parallel.
#
# The stages copy in only the workspace packages their app imports, not the
# whole repo, so that a change to one app doesn't rebuild the others (and a
# change to docs, CI or this Dockerfile doesn't rebuild any). When an app
# starts importing another workspace package, add it to its stage.

################# Workers prod dependencies ##############
# The workers bundle the workspace packages into dist/ (see tsdown.config.ts),
# so their production node_modules only depend on the manifests and the
# lockfile. Deploying them from here, before any source is copied in, keeps
# this (large) layer cached across code changes.
FROM base AS workers_deps

# inject_workspace_packages lets pnpm deploy from the lockfile instead of
# resolving every version again. By default pnpm hard links files from its store,
# which is slow here: overlayfs first copies each one up from the layer below.
RUN --mount=type=cache,target=/root/.cache/pnpm \
    CI=true \
    pnpm_config_inject_workspace_packages=true \
    pnpm_config_package_import_method=copy \
    pnpm deploy --node-linker=isolated --filter @karakeep/workers --prod /prod/workers

################# Server packages ##############
# The workspace packages shared by the web app, the workers and the cli.
FROM base AS server_packages

COPY tooling/typescript ./tooling/typescript
COPY packages/shared ./packages/shared
COPY packages/db ./packages/db
COPY packages/plugins ./packages/plugins
COPY packages/shared-server ./packages/shared-server
COPY packages/trpc ./packages/trpc

################# DB Migrations Builder ##############
FROM base AS db_migrations_builder

COPY tooling/typescript ./tooling/typescript
COPY packages/shared ./packages/shared
COPY packages/db ./packages/db

# Bundle migrate.ts and its dependencies into one file, since /db_migrations
# has no node_modules. rolldown transforms TypeScript without the TypeScript
# API, which ncc's ts-loader needed. better-sqlite3 picks its prebuilt binary
# by a computed path that can't be bundled, so it's copied in unbundled; its
# only dependency, node-addon-api, is just for building the binary from source.
RUN cd packages/db && \
    pnpm exec rolldown migrate.ts --platform node --format cjs \
      --external better-sqlite3 --file /db_migrations/index.js && \
    cp -R drizzle /db_migrations && \
    sqlite_dir=$(node -p "require('path').dirname(require.resolve('better-sqlite3/package.json'))") && \
    mkdir -p /db_migrations/node_modules/better-sqlite3 && \
    cp -R "$sqlite_dir/package.json" "$sqlite_dir/lib" "$sqlite_dir/prebuilds" \
      /db_migrations/node_modules/better-sqlite3/

################# Web Builder ##############
FROM server_packages AS web_builder

COPY tooling/tailwind ./tooling/tailwind
COPY packages/api ./packages/api
COPY packages/sdk ./packages/sdk
COPY packages/shared-react ./packages/shared-react
COPY apps/mcp ./apps/mcp
COPY apps/web ./apps/web

RUN (cd apps/web && pnpm exec next build --experimental-build-mode compile)

################# Workers Builder ##############
FROM server_packages AS workers_builder

COPY apps/workers ./apps/workers

RUN (cd apps/workers && pnpm build)

################# CLI Builder ##############
FROM server_packages AS cli_builder

# The cli embeds the agent skill (see vite.config.mts).
COPY skills ./skills
COPY apps/cli ./apps/cli

RUN (cd apps/cli && pnpm build)

################# MCP Builder ##############
FROM base AS mcp_builder

COPY tooling/typescript ./tooling/typescript
COPY packages/shared ./packages/shared
COPY packages/sdk ./packages/sdk
COPY apps/mcp ./apps/mcp

RUN (cd apps/mcp && pnpm build)

################# The All-in-one builder ##############
# Layers are ordered from least to most often changing: system packages and
# pinned binaries first, then the s6 config, then the app outputs.
FROM node:${NODE_VERSION}-slim AS aio_builder
LABEL org.opencontainers.image.source="https://github.com/karakeep-app/karakeep"
WORKDIR /app

# The runtime only needs node. The package managers bundled in the base image
# (npm, corepack, yarn) carry their own dependencies, which vulnerability
# scanners flag in the image although nothing here runs them.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV PORT 3000
ENV HOSTNAME "0.0.0.0"
EXPOSE 3000

######################
# Install runtime deps
######################
# ca-certificates, wget and xz-utils are for s6-overlay; curl for yt-dlp;
# libjemalloc2 for the web and worker processes (see svc-web/run and
# svc-workers/run), linked to a fixed path since the library's directory
# depends on the architecture; poppler-utils
# (pdftoppm) renders PDF screenshots, with fonts-urw-base35 standing in for
# the standard PDF fonts and poppler-data for CJK text when a PDF doesn't
# embed its fonts.
RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        ca-certificates \
        curl \
        ffmpeg \
        fonts-urw-base35 \
        libjemalloc2 \
        poppler-data \
        poppler-utils \
        wget \
        xz-utils \
    && ln -s "$(dpkg -L libjemalloc2 | grep '/libjemalloc.so.2$')" /usr/local/lib/libjemalloc.so.2 \
    && rm -rf /var/lib/apt/lists/*

######################
# Prepare s6-overlay
######################
# The tarballs are verified against checksums pinned here, so a re-uploaded
# release asset can't change what ends up in the image. When bumping the
# version, take the checksums from the `.sha256` file published next to each
# asset and verify them against the downloaded files.
ARG S6_OVERLAY_VERSION=3.2.1.0
ARG S6_OVERLAY_NOARCH_SHA256=42e038a9a00fc0fef70bf0bc42f625a9c14f8ecdfe77d4ad93281edf717e10c5
ARG S6_OVERLAY_X86_64_SHA256=8bcbc2cada58426f976b159dcc4e06cbb1454d5f39252b3bb0c778ccf71c9435
ARG S6_OVERLAY_AARCH64_SHA256=c8fd6b1f0380d399422fc986a1e6799f6a287e2cfa24813ad0b6a4fb4fa755cc
ARG TARGETARCH

RUN case ${TARGETARCH} in \
            "amd64")  S6_ARCH=x86_64;  S6_ARCH_SHA256=${S6_OVERLAY_X86_64_SHA256}  ;; \
            "arm64")  S6_ARCH=aarch64; S6_ARCH_SHA256=${S6_OVERLAY_AARCH64_SHA256} ;; \
            *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
        esac \
    && S6_URL=https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION} \
    && wget -q "${S6_URL}/s6-overlay-noarch.tar.xz" -O /tmp/s6-overlay-noarch.tar.xz \
    && echo "${S6_OVERLAY_NOARCH_SHA256}  /tmp/s6-overlay-noarch.tar.xz" | sha256sum -c - \
    && wget -q "${S6_URL}/s6-overlay-${S6_ARCH}.tar.xz" -O /tmp/s6-overlay-${S6_ARCH}.tar.xz \
    && echo "${S6_ARCH_SHA256}  /tmp/s6-overlay-${S6_ARCH}.tar.xz" | sha256sum -c - \
    && tar -C / -Jxpf /tmp/s6-overlay-noarch.tar.xz \
    && tar -C / -Jxpf /tmp/s6-overlay-${S6_ARCH}.tar.xz \
    && rm -f /tmp/s6-overlay-noarch.tar.xz /tmp/s6-overlay-${S6_ARCH}.tar.xz

# s6-overlay requires /run to be owned by the container user. Its init fixes
# this at runtime via the setuid suexec helper, which Kubernetes runAsNonRoot
# (no_new_privs), rootless docker and no-new-privileges setups deny — so bake
# it for the node user.
RUN chown node:node /run

######################
# yt-dlp and monolith
######################
# yt-dlp >=2025.x requires a JavaScript runtime to extract YouTube formats.
# Deno is yt-dlp's default but is not present in this image. Node is the
# base image and is fully supported by yt-dlp (min v20). Point yt-dlp at it
# via its system config file so every invocation picks it up without
# changes to the worker. Fixes karakeep-app/karakeep#2758.
RUN echo "--js-runtimes node" > /etc/yt-dlp.conf

# Pinned and checksum-verified rather than taken from `releases/latest`, so the
# image doesn't run whatever was uploaded last. yt-dlp has to keep up with site
# changes, so bump this before cutting a release. The checksums come from the
# release's SHA2-256SUMS file; verify them against the downloaded binaries.
ARG YTDLP_VERSION=2026.10.26
ARG YTDLP_LINUX_SHA256=767ba9dce7052aa196f8b12652f433d76de128ba168966fa84b6394d5e6c6795
ARG YTDLP_LINUX_AARCH64_SHA256=e87e9533e89fe5889abaa21f5114dfe7756d6aa6219b83551add04d48b18e483
RUN case ${TARGETARCH} in \
        "amd64")  YTDLP_FILE=yt-dlp_linux;         YTDLP_SHA256=${YTDLP_LINUX_SHA256} ;; \
        "arm64")  YTDLP_FILE=yt-dlp_linux_aarch64; YTDLP_SHA256=${YTDLP_LINUX_AARCH64_SHA256} ;; \
        *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
    esac \
    && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${YTDLP_FILE} -o /usr/local/bin/yt-dlp \
    && echo "${YTDLP_SHA256}  /usr/local/bin/yt-dlp" | sha256sum -c - \
    && chmod +x /usr/local/bin/yt-dlp

# The COPY --link layers below don't depend on the layers before them, so
# BuildKit reuses each one (and registries dedupe its blob) as long as its own
# content is unchanged: a web-only change doesn't recreate the workers layers,
# and a yt-dlp bump doesn't recreate any of them.
COPY --link --from=monolith_builder /usr/local/cargo/bin/monolith /usr/local/bin/monolith

# Copy the s6-overlay config
COPY --link --chmod=755 ./docker/root/etc/s6-overlay /etc/s6-overlay

ENV NODE_ENV production
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXTAUTH_URL_INTERNAL=http://localhost:${PORT}
# Cap glibc malloc arenas so libuv, better-sqlite3, and libvips threads don't
# retain hundreds of MB of unreturned native RSS on multi-core hosts.
ENV MALLOC_ARENA_MAX=2

COPY --link --from=db_migrations_builder /db_migrations /db_migrations

######################
# Prepare the workers app
######################
COPY --link --from=workers_deps /prod/workers /app/apps/workers
COPY --link --from=workers_builder /app/apps/workers/dist /app/apps/workers/dist

######################
# Prepare the web app
######################
# The traced node_modules get a layer of their own, which code-only changes
# leave unchanged. Owned by the node user (uid 1000) like the rest of the
# standalone output.
COPY --link --from=web_builder --chown=1000:1000 /app/apps/web/.next/standalone/node_modules ./node_modules
COPY --link --from=web_builder --chown=1000:1000 --exclude=node_modules /app/apps/web/.next/standalone ./
COPY --link --from=web_builder /app/apps/web/public ./apps/web/public

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --link --from=web_builder --chown=1000:1000 /app/apps/web/.next/static ./apps/web/.next/static

# Set the correct permission for prerender cache. The --chown above also hands
# /app to the node user; give it back to root, as before --link.
RUN mkdir -p ./apps/web/.next && chown node:node ./apps/web/.next \
    && chown root:root /app

# Last, since it changes with every release.
ARG SERVER_VERSION=nightly
ENV SERVER_VERSION=${SERVER_VERSION}

ENTRYPOINT ["/init"]

################# The AIO ##############

FROM aio_builder AS aio

RUN touch /etc/s6-overlay/s6-rc.d/user/contents.d/init-db-migration \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-web \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-workers

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

################# The web container ##############

FROM aio_builder AS web

RUN touch /etc/s6-overlay/s6-rc.d/user/contents.d/init-db-migration \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-web
ENV USING_LEGACY_SEPARATE_CONTAINERS=true

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

################# The workers container ##############

FROM aio_builder AS workers

# In the current implemtation, the workers assume the migration
# is done for them.
RUN rm /etc/s6-overlay/s6-rc.d/svc-workers/dependencies.d/init-db-migration \
    && touch /etc/s6-overlay/s6-rc.d/user/contents.d/svc-workers
ENV USING_LEGACY_SEPARATE_CONTAINERS=true

################# The cli ##############
FROM node:${NODE_VERSION}-slim AS cli
LABEL org.opencontainers.image.source="https://github.com/karakeep-app/karakeep"
WORKDIR /app

# See aio_builder.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --link --from=cli_builder /app/apps/cli/dist/index.mjs apps/cli/index.mjs

WORKDIR /app/apps/cli

ARG SERVER_VERSION=nightly
ENV SERVER_VERSION=${SERVER_VERSION}

ENTRYPOINT ["node", "index.mjs"]

################# MCP server ##############
FROM node:${NODE_VERSION}-slim AS mcp
LABEL org.opencontainers.image.source="https://github.com/karakeep-app/karakeep"
WORKDIR /app

# See aio_builder.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --link --from=mcp_builder /app/apps/mcp/dist/index.js apps/mcp/index.js

WORKDIR /app/apps/mcp

ENTRYPOINT ["node", "index.js"]
