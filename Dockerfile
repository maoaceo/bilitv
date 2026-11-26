FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-bookworm-slim
ENV NODE_ENV=production BIND=0.0.0.0 PORT=8601 DEFAULT_PORT=8601 \
    PORT_MAP=8601:api,8602:app,8603:passport,8604:account,8605:bangumi,8606:member \
    STATE_DB=/data/data.sqlite3 LOG_DIR=/data/logs
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json *.js ./
COPY public ./public
COPY deploy/docker-entrypoint.sh /usr/local/bin/bilitv-entrypoint
RUN mkdir -p /data/logs && chown -R node:node /app /data && chmod 755 /usr/local/bin/bilitv-entrypoint
USER node
EXPOSE 8601 8602 8603 8604 8605 8606
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "require('http').get('http://127.0.0.1:8601/status-api',r=>{r.resume();process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1))"
ENTRYPOINT ["bilitv-entrypoint"]
CMD ["node", "server.js"]
