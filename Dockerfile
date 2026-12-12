# One image for both roles: `node src/api.mjs` or `node src/worker.mjs`.
# The Playwright image ships Chromium and its system libraries; Ghostscript does the compression step.
FROM mcr.microsoft.com/playwright:v1.66.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends ghostscript && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN mkdir -p /data && chown pwuser:pwuser /data
USER pwuser
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0
CMD ["node", "src/api.mjs"]
