FROM node:24-slim AS base
# Prisma's migration engine links against OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY . .
RUN npm run build
# Reinstall only what the server needs at runtime; the web app is already compiled.
RUN rm -rf node_modules apps/*/node_modules && npm ci --omit=dev --workspace=@statusly/server --workspace=@statusly/shared

# One image, two processes: web (default) and worker. Node 24 runs the TypeScript sources directly.
FROM base
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app .
USER node
WORKDIR /app/apps/server
EXPOSE 3000
CMD ["node", "src/web.ts"]
