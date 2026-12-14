# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/bm-adapter/package.json packages/bm-adapter/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts

COPY packages ./packages
COPY apps ./apps

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

LABEL org.opencontainers.image.title="Basic Memory Studio" \
      org.opencontainers.image.description="Self-hosted web workbench for Basic Memory over MCP Streamable HTTP" \
      org.opencontainers.image.source="https://github.com/slhaf/BasicMemory-Studio" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3840
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/apps/web/dist

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY packages/bm-adapter/package.json packages/bm-adapter/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm ci --omit=dev --ignore-scripts --workspace=@bms/shared --workspace=@bms/bm-adapter --workspace=@bms/server && mkdir -p /data && chown -R node:node /app /data

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/bm-adapter/dist ./packages/bm-adapter/dist
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist

USER node
EXPOSE 3840
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3840) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
