# syntax=docker/dockerfile:1
FROM node:20-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# better-sqlite3 is a native module. npm tries a prebuilt binary first, but falls back to compiling
# when none matches the platform/Node version (this happened on linux/arm64), so the compiler
# toolchain is installed here. It stays in this stage only; the runner image never sees it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN npm ci

FROM node:20-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:20-bookworm-slim AS runner
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends tzdata \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Asia/Bangkok \
    DB_PATH=/data/app.db \
    SEED_MODE=always \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Standalone output is flat here (no parent lockfile): server.js, node_modules/ (incl. the
# better-sqlite3 native binding) and the traced server code.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Migrations are read from process.cwd()/drizzle at startup.
COPY --from=build --chown=node:node /app/drizzle ./drizzle

RUN mkdir -p /data && chown node:node /data
VOLUME /data
# Starts as root only to give /data to `node` (a hosted volume arrives root-owned), then runs the
# app as `node`; see docker-entrypoint.sh.
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
