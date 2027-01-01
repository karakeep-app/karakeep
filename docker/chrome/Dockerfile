# syntax=docker/dockerfile:1.7

# Google Chrome only ships Linux builds for amd64, so arm64 images fall back to
# Debian's Chromium. Google Chrome is preferred where available: bot-protection
# vendors are much more suspicious of the Chromium build than of Chrome.
ARG DEBIAN_DIGEST=sha256:a99cfc517144bc59b1978475ec53b46ecabec7e43635402ee5b77cc54cd1b20a
ARG GOOGLE_CHROME_VERSION=159.0.8154.112

FROM docker.io/library/debian:trixie-slim@${DEBIAN_DIGEST} AS base-amd64
ARG GOOGLE_CHROME_VERSION
LABEL org.opencontainers.image.version="${GOOGLE_CHROME_VERSION}"

# arm64 installs whatever Chromium Debian ships, so it doesn't claim the Google
# Chrome version.
FROM docker.io/library/debian:trixie-slim@${DEBIAN_DIGEST} AS base-arm64

FROM base-${TARGETARCH}

ARG TARGETARCH
ARG DEBIAN_DIGEST
ARG GOOGLE_CHROME_VERSION
ARG BUILD_REVISION=unknown
ARG BUILD_CREATED=unknown

LABEL org.opencontainers.image.title="Karakeep Chrome" \
      org.opencontainers.image.description="Headless Chrome tested and distributed for Karakeep" \
      org.opencontainers.image.source="https://github.com/karakeep-app/karakeep" \
      org.opencontainers.image.revision="${BUILD_REVISION}" \
      org.opencontainers.image.created="${BUILD_CREATED}" \
      org.opencontainers.image.base.name="docker.io/library/debian:trixie-slim" \
      org.opencontainers.image.base.digest="${DEBIAN_DIGEST}"

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      socat \
      tini \
      fonts-liberation \
      fonts-noto-core \
      fonts-noto-cjk \
      fonts-noto-color-emoji \
 && if [ "$TARGETARCH" = "amd64" ]; then \
      curl -fsSL -o /tmp/google-chrome.deb \
        "https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/google-chrome-stable_${GOOGLE_CHROME_VERSION}-1_amd64.deb" \
      && apt-get install -y --no-install-recommends /tmp/google-chrome.deb \
      && rm /tmp/google-chrome.deb \
      && ln -s /usr/bin/google-chrome-stable /usr/local/bin/karakeep-chrome; \
    else \
      apt-get install -y --no-install-recommends chromium \
      && ln -s /usr/bin/chromium /usr/local/bin/karakeep-chrome; \
    fi \
 && apt-get purge -y curl \
 && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

COPY --chmod=755 docker/chrome/entrypoint.sh /usr/local/bin/chrome-entrypoint.sh

# Pages can ask Chrome to prefetch or prerender URLs (speculation rules). Those
# requests skip the crawler's request checks, so turn preloading off. Google
# Chrome and Debian's Chromium read policies from different directories.
COPY docker/chrome/policy.json /etc/opt/chrome/policies/managed/karakeep.json
COPY docker/chrome/policy.json /etc/chromium/policies/managed/karakeep.json

# Nothing here needs setuid/setgid binaries (Chrome runs as nobody and doesn't
# use the setuid chrome-sandbox helper), so remove every path back to root.
RUN find / -xdev -perm /6000 -type f -exec chmod a-s {} +

ENV HOME=/tmp
USER 65534:65534
EXPOSE 9222
# Chrome doesn't reap orphaned processes, so it can't be PID 1. -s keeps tini from
# warning when the container already has an init (e.g. `init: true` in Compose).
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "/usr/local/bin/chrome-entrypoint.sh"]
