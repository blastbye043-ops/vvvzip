# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# This Dockerfile MUST be built with the repo root as the build context
# (not apps/api), because it's a pnpm workspace: api
# depends on packages/api-zod via "workspace:*".
#
#   docker build -f apps/api/Dockerfile .
#
# On Render, set:
#   Dockerfile Path:      apps/api/Dockerfile
#   Docker Build Context: .   (repo root)
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: build ────────────────────────────────────────────────────────────
FROM node:22-slim AS build

RUN corepack enable && corepack prepare pnpm@10.15.0 --activate

WORKDIR /repo

COPY . .

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @workspace/api... run build

# ── Stage 2: runtime ───────────────────────────────────────────────────────────
FROM node:22-slim AS runtime

# ffmpeg (audio/video muxing + mp3 conversion) + curl (to fetch yt-dlp) + ca-certs
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Standalone yt-dlp binary — yt-dlp_linux is a self-contained build with its
# own embedded Python interpreter. (The plain "yt-dlp" release asset is a
# Python zipapp that requires a separately installed python3 on PATH — this
# image intentionally doesn't have one, to keep it small.)
RUN curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
 && chmod a+rx /usr/local/bin/yt-dlp

WORKDIR /app

# esbuild bundled almost everything into a single file (see build.mjs),
# so the runtime image only needs the built output — no node_modules copy.
COPY --from=build /repo/apps/api/dist ./dist

ENV NODE_ENV=production
ENV YT_DLP_PATH=/usr/local/bin/yt-dlp
ENV FFMPEG_PATH=/usr/bin/ffmpeg
ENV DOWNLOADS_DIR=/tmp/ytdown-downloads

EXPOSE 8080

CMD ["node", "--enable-source-maps", "dist/index.mjs"]
