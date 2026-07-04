# --- Build stage: has devDependencies + TypeScript compiler ---
FROM node:22-alpine AS build
WORKDIR /app

# Copy only manifest files first so this layer is cached unless
# dependencies actually change (avoids re-running npm install on
# every source code edit).
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# --- Production stage: only runtime deps + compiled output ---
FROM node:22-alpine AS production
WORKDIR /app

ENV NODE_ENV=production

# Run as a non-root user. Node's official image ships a 'node' user
# already (uid 1000) — no need to create one manually.
USER node

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node --from=build /app/dist ./dist

EXPOSE 3000

# Node's own health check (curl isn't in alpine by default and adding
# it just for this bloats the image). Kubernetes probes below are the
# real check; this is a fallback for `docker run` without k8s.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "require('http').get('http://localhost:3000/api/health/live', r => process.exit(r.statusCode===200?0:1)).on('error', () => process.exit(1))"

CMD ["node", "dist/server.js"]
