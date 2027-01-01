FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY public public
COPY server.mjs .
USER node
ENV HOME=/dev/shm TMPDIR=/dev/shm
CMD ["node","server.mjs"]
