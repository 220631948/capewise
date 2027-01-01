# ============================================================
# FILE: Dockerfile
# PURPOSE:
#   Production container image for the CapeWise Express API host
#   (dist/server.cjs) deployed as the main Azure App Service container
#   alongside the localhost Valhalla routing sidecar.
# RESPONSIBILITIES:
#   - Package dist/server.cjs (without dangling sourceMappingURL),
#     package.json, public/data/suburb-choropleth.geojson, and
#     firebase-applet-config.json on Node 24 LTS
#   - Run as non-root user on port 8080 with /api/health liveness check
# ============================================================

FROM node:24-slim

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080

COPY package.json ./package.json
COPY dist/server.cjs ./dist/server.cjs
COPY public/data/suburb-choropleth.geojson ./public/data/suburb-choropleth.geojson
COPY firebase-applet-config.json ./firebase-applet-config.json

RUN if tail -n 1 /app/dist/server.cjs | grep -q '^//# sourceMappingURL='; then \
      sed '$d' /app/dist/server.cjs > /app/dist/server.cjs.tmp && \
      mv /app/dist/server.cjs.tmp /app/dist/server.cjs; \
    fi && \
    chown -R node:node /app

USER node

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.cjs"]
