# syntax=docker/dockerfile:1
ARG NODE_VERSION=26
ARG PNPM_VERSION=11.8.0

# --- Build the web app ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

# --- Production dependencies (compiles argon2 and better-sqlite3) ---------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
ARG PNPM_VERSION
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-types/package.json packages/api-types/
COPY packages/server/package.json packages/server/
COPY packages/job-server/package.json packages/job-server/
COPY packages/components/package.json packages/components/
COPY packages/web/package.json packages/web/
COPY packages/e2e/package.json packages/e2e/
COPY packages/plugin-example/package.json packages/plugin-example/
RUN pnpm install --frozen-lockfile --prod \
  --filter @hyllahq/server... --filter @hyllahq/job-server...

# --- Runtime -------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ARG PNPM_VERSION
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg poppler-utils fonts-liberation \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@${PNPM_VERSION}
ENV NODE_ENV=production \
    PORT=3100 \
    DB_DRIVER=sqlite \
    SQLITE_PATH=/data/hyllahq.db \
    STORAGE_FS_PATH=/data/files \
    WEB_DIST_DIR=/app/packages/web/dist
WORKDIR /app
COPY --from=deps /app /app
COPY packages/api-types packages/api-types
COPY packages/server packages/server
COPY packages/job-server packages/job-server
COPY packages/plugin-example packages/plugin-example
COPY --from=build /app/packages/web/dist packages/web/dist
RUN mkdir /data && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3100)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# API and web app. Run the job server with: pnpm --filter @hyllahq/job-server start
CMD ["pnpm", "--filter", "@hyllahq/server", "start"]
