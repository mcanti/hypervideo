FROM node:22-alpine AS builder
WORKDIR /app
COPY client/package.json client/package-lock.json* ./client/
RUN cd client && npm ci
COPY client/ ./client/
RUN cd client && npm run build

FROM node:22-alpine
RUN apk add --no-cache util-linux ffmpeg python3 make g++ chromium gcompat font-noto-emoji procps curl unzip
# HyperFrames frame capture needs chrome-headless-shell (full chromium stalls:
# "BeginFrame did not run"). Fetch it explicitly over IPv4 — the host's IPv6
# path to storage.googleapis.com is rejected with 403 and Coolify builds with
# --network host.
ARG CHS_VERSION=155.0.8055.0
RUN curl -4fsSL -o /tmp/chs.zip \
      "https://storage.googleapis.com/chrome-for-testing-public/${CHS_VERSION}/linux64/chrome-headless-shell-linux64.zip" \
 && mkdir -p /opt/chs \
 && unzip -q /tmp/chs.zip -d /opt/chs \
 && rm /tmp/chs.zip \
 && ln -sf /opt/chs/chrome-headless-shell-linux64/chrome-headless-shell /usr/local/bin/chrome-headless-shell
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
ENV CHROME_HEADLESS_SHELL_PATH=/usr/local/bin/chrome-headless-shell
ENV HYPERFRAMES_BROWSER_PATH=/usr/local/bin/chrome-headless-shell
WORKDIR /app
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev
# The renderer is part of the image: without this every new container downloads
# whatever version is newest. Keep it equal to the player and runtime version
# used for previews (client/index.html, server composition-prepare.js).
RUN PUPPETEER_SKIP_DOWNLOAD=true npm install -g hyperframes@0.9.106
# yt-dlp fetches the source video of a recap (Node runs YouTube's scripts for
# it). Sites change often: raise the version and rebuild when downloads fail.
ARG YTDLP_VERSION=2026.11.23
RUN python3 -m venv /opt/yt-dlp \
 && /opt/yt-dlp/bin/pip install --no-cache-dir --disable-pip-version-check "yt-dlp[default]==${YTDLP_VERSION}" \
 && ln -sf /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp
ENV YTDLP_PATH=/usr/local/bin/yt-dlp
COPY server/ ./server/
COPY scripts/align-narration.py ./scripts/align-narration.py
COPY scripts/cleanup.js ./scripts/cleanup.js
COPY --from=builder /app/client/dist ./client/dist
RUN mkdir -p /app/server/data /app/server/renders
EXPOSE 3017
CMD ["node", "server/src/bootstrap.js"]
