# Builds @mapbox/mcp-docs-server from servers/docs, with the repo root as
# the build context: docker build -f servers/docs/Dockerfile -t mapbox-mcp-docs .
FROM node:22-slim AS build

# pnpm at the packageManager version in package.json.
RUN corepack enable

WORKDIR /repo

# Install dependencies, skipping install scripts
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY servers/docs/package.json servers/docs/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @mapbox/mcp-docs-server...

# Copy the server and build it. git isn't in the image, so version.json gets
# the package version with fallback git fields, as before the move.
COPY servers/docs servers/docs
RUN pnpm --filter @mapbox/mcp-docs-server run build

# Production dependencies and the build, without workspace symlinks
RUN pnpm --filter @mapbox/mcp-docs-server deploy --prod --legacy --ignore-scripts /app

FROM node:22-slim

WORKDIR /app
COPY --from=build /app ./

USER node

CMD ["node", "dist/esm/index.js"]
