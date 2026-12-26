# Stage 1: Build Vite client and verify TypeScript compilation
FROM node:24-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json vite.config.ts index.html ./
RUN pnpm install --frozen-lockfile

COPY src ./src
COPY tests ./tests
RUN pnpm run build

# Stage 2: Minimal production runtime (non-root node user)
FROM node:24-alpine AS runtime
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

ENV NODE_ENV=production
ENV PORT=4101
ENV CREW_STORE_PATH=/app/.data/crew-os.json

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
RUN pnpm install --frozen-lockfile

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src ./src

RUN mkdir -p /app/.data && chown -R node:node /app

USER node
EXPOSE 4101
VOLUME ["/app/.data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4101/api/health || exit 1

CMD ["pnpm", "run", "start"]
