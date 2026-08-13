# =============================================================================
# PortGate back-end — multi-stage build
#
# One image, three entrypoints (LLD 20.1 / 9.3):
#   serve    node main.js                        the HTTP API
#   batch    node src/entrypoints/batch.js       the daily run
#   migrate  node src/entrypoints/migrate.js     schema migration (closes OI-01)
#
# The migration scripts are therefore bit-identical to the ones the running
# application expects, which is the whole reason OI-01 was closed this way
# rather than with a fourth image.
# =============================================================================

# --- Stage 1: dependencies ---------------------------------------------------
# Separated so `npm ci` is cached against package files alone. Editing source
# does not re-resolve the dependency tree.
FROM node:20-alpine AS deps

WORKDIR /app
COPY package.json package-lock.json ./

# --omit=dev: pino-pretty, eslint, typescript and vitest have no run-time role.
# LOG_PRETTY defaults to false in a container, so pino falls back to raw JSON.
RUN npm ci --omit=dev --no-audit --no-fund

# --- Stage 2: runtime --------------------------------------------------------
FROM node:20-alpine AS runtime

# dumb-init is PID 1. Without it Node runs as PID 1, where the kernel applies
# no default signal handlers — SIGTERM would be ignored and `docker stop` would
# fall through to SIGKILL after 10s, defeating the graceful shutdown entirely.
RUN apk add --no-cache dumb-init tzdata curl

# LLD 26.3 / 26.4 express every schedule in IST. A container defaulting to UTC
# would run the batch and the watchdog five and a half hours out.
ENV TZ=Asia/Kolkata
RUN cp /usr/share/zoneinfo/Asia/Kolkata /etc/localtime && echo "Asia/Kolkata" > /etc/timezone

ENV NODE_ENV=production

WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node main.js ./
COPY --chown=node:node src ./src
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node scripts ./scripts

# Host-mounted at run time; created here so the non-root user owns them even if
# the mount is absent.
RUN mkdir -p /app/data/inbound /app/data/archive /app/data/reject \
    && chown -R node:node /app/data

# The `node` user ships with the base image. Running as root would let a
# compromised process write to its own code.
USER node

EXPOSE 8787

# Liveness only — deliberately not /health/ready. A database outage must not
# make Docker kill and restart a process that is itself healthy.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD curl -fsS http://localhost:8787/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "main.js"]
