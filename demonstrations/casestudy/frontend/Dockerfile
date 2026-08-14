# =============================================================================
# PortGate front-end — multi-stage build
#
# Node builds the bundle; nginx:alpine serves it. Node does NOT survive into
# the runtime image: an SPA is static files, and shipping a JavaScript runtime
# to serve them would add an interpreter, a package tree and a patch cadence to
# the attack surface for no functional gain.
#
# ONE IMAGE, ANY ENVIRONMENT (decision D-04). Angular's environment.ts files
# bake configuration into the bundle at build time, which would mean rebuilding
# to move from Dev to UAT and would make "the artefact that passed testing" a
# different artefact from "the artefact deployed". The entrypoint writes
# assets/config.json from container environment variables instead.
# =============================================================================

# --- Stage 1: build ----------------------------------------------------------
# Node 20 to match the backend image, so both halves of the system are built on
# one runtime version rather than two.
FROM node:20-alpine AS build

WORKDIR /app

# Copied alone so `npm ci` caches against the lockfile. Editing a component does
# not re-resolve the dependency tree.
COPY package.json package-lock.json ./

# NOT --omit=dev: the Angular compiler, the CLI and the TypeScript toolchain are
# all devDependencies, and without them there is nothing to build.
RUN npm ci --no-audit --no-fund

COPY angular.json tsconfig.json tsconfig.app.json ./
COPY src ./src

RUN npm run build

# --- Stage 2: runtime --------------------------------------------------------
FROM nginx:alpine AS runtime

# tzdata so container timestamps in the access log line up with the batch
# window and the backend's log lines (LLD 26.3), which are all IST.
RUN apk add --no-cache tzdata
ENV TZ=Asia/Kolkata

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.sh /docker-entrypoint.d/40-portgate-config.sh

COPY --from=build /app/dist/portgate/browser /usr/share/nginx/html

# The stock nginx image runs its entrypoint scripts as root and drops to the
# `nginx` user for the worker processes. The config file must be writable by
# that entrypoint and readable by the workers.
RUN chmod +x /docker-entrypoint.d/40-portgate-config.sh \
    && chown -R nginx:nginx /usr/share/nginx/html

EXPOSE 80

# Served by NGINX itself, so this reports the web tier's health and says
# nothing about the API. Conflating the two would let a backend outage take the
# static site down with it.
# 127.0.0.1, NOT localhost: inside the container `localhost` resolves to ::1
# first, and `listen 80;` binds IPv4 only — so the probe would get a connection
# refused and mark a perfectly healthy container unhealthy.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://127.0.0.1/healthz || exit 1
