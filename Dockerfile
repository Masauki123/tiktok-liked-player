FROM node:22-slim

ENV NODE_ENV=production \
    PORT=10000 \
    DATA_DIR=/app/data \
    PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-pip ca-certificates chromium fonts-liberation \
 && pip3 install --no-cache-dir --break-system-packages yt-dlp \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 10000
CMD ["node", "server/index.js"]
