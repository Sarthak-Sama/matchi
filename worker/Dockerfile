# Build from the top of the repository: docker build -f worker/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN npm install --global pnpm@11.5.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json shared/
COPY worker/package.json worker/
RUN pnpm install --frozen-lockfile --filter @tokyo/worker...
COPY shared shared
COPY worker worker
RUN pnpm --filter @tokyo/shared build && pnpm --filter @tokyo/worker build
RUN pnpm --filter @tokyo/worker deploy --legacy --prod /app

FROM node:22-bookworm-slim
ENV NODE_ENV=production MATCHI_MODELS_DIR=/models
RUN mkdir /models && chown node:node /models
WORKDIR /app
COPY --from=build /app ./
USER node
EXPOSE 8790
# Node itself is the main process, so it receives the stop signal.
CMD ["node", "dist/main.js"]
