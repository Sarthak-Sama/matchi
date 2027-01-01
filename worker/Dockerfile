# Build from the top of the repository: docker build -f worker/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN npm install --global pnpm@11.5.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY worker/package.json worker/
COPY api/package.json api/
RUN pnpm install --frozen-lockfile --filter @tokyo/worker... --filter @tokyo/api...
COPY shared shared
COPY worker worker
COPY api api
RUN pnpm --filter @tokyo/shared build && pnpm --filter @tokyo/worker build && pnpm --filter @tokyo/api build
RUN pnpm --filter @tokyo/worker deploy --legacy --prod /app && pnpm --filter @tokyo/api deploy --legacy --prod /api

FROM node:22-bookworm-slim
ENV NODE_ENV=production MATCHI_MODELS_DIR=/models
RUN mkdir /models && chown node:node /models
WORKDIR /app
COPY --from=build /app ./
# Homes are ranked for an alert by the API's own code, which rank.ts finds at ../../api.
COPY --from=build /api /api
USER node
EXPOSE 8790
# Node itself is the main process, so it receives the stop signal.
CMD ["node", "dist/main.js"]
