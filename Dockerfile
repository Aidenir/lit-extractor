# syntax=docker/dockerfile:1

FROM node:22-slim

WORKDIR /app

# Install dependencies first to leverage Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy application source
COPY server.js scraper.js scraper-lib.js ./
COPY public ./public

ENV NODE_ENV=production \
    PORT=3001 \
    STORIES_DIR=/data/stories \
    DATA_DIR=/data

EXPOSE 3001

CMD ["node", "server.js"]
