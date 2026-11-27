FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY content ./content
COPY assets ./assets
COPY src ./src
RUN node src/build.mjs && rm -rf content/journal/drafts
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT:-8080}/healthz || exit 1
CMD ["node", "src/server.mjs"]
