FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# The site is served from /app/site/dist. Only /app/site is writable by the runtime user, so scheduled
# publication can rebuild into /app/site/dist-next and swap it in; code and content stay read-only.
ENV DIST_DIR=/app/site/dist
# The one runtime dependency (the Postgres driver). devDependencies (tests, QA) stay out of the image.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY content ./content
COPY assets ./assets
COPY src ./src
ARG BUILD_DATE=
RUN mkdir -p /app/site && BUILD_DATE=$BUILD_DATE node src/build.mjs && rm -rf content/journal/drafts && chown -R node:node /app/site
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT:-8080}/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.mjs"]
