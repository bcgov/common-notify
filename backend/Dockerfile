# Build
FROM mirror.gcr.io/library/node:24.22.1-slim AS build

# Copy, build static files; see .dockerignore for exclusions
WORKDIR /app
COPY . ./
RUN npm ci --ignore-scripts --no-update-notifier && npm run build

# Dependencies
FROM mirror.gcr.io/library/node:24.22.1-slim AS dependencies

# Copy, build static files; see .dockerignore for exclusions
WORKDIR /app
COPY . ./
RUN npm ci --ignore-scripts --no-update-notifier --omit=dev

# Deploy using minimal Distroless image
FROM gcr.io/distroless/nodejs22-debian13:nonroot
ENV NODE_ENV=production

# Copy app and dependencies
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

# Boilerplate, not used in OpenShift/Kubernetes
EXPOSE 3000
# Exec form through node: distroless has no shell and no curl, so the previous shell-form
# curl check could never run. Path matches the chart's probes.
HEALTHCHECK --interval=30s --timeout=3s CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Nonroot user. The heap limit is set per environment by the Helm chart (NODE_OPTIONS from
# backend.heapMb), not baked in here, so it can be raised without rebuilding the image.
USER nonroot
CMD ["/app/dist/main"]
