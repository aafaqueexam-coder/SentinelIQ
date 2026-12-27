# Everything needed to build the app and to update the database tables
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10
COPY . .
RUN pnpm install --frozen-lockfile
# The website contains this key. It is not a secret.
ARG VITE_CLERK_PUBLISHABLE_KEY
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" && pnpm run build
USER node
CMD ["node", "lib/db/node_modules/drizzle-kit/bin.cjs", "push", "--config", "lib/db/drizzle.config.ts"]

FROM node:22-bookworm-slim AS server
WORKDIR /app
COPY --from=build /app/artifacts/api-server/dist ./
USER node
CMD ["node", "--enable-source-maps", "index.mjs"]

FROM caddy:2-alpine AS website
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/artifacts/soc-platform/dist/public /srv
