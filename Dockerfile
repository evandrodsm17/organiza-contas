FROM node:24.13.0-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
# Enable the experimental vault in the deployed image; explicit runtime override 0 disables it.
ENV ORGANIZA_VAULT_BETA=1
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-por tesseract-ocr-eng zbar-tools imagemagick && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --chown=node:node server ./server
COPY --chown=node:node assets ./assets
COPY --chown=node:node index.html favicon.ico site.webmanifest push-sw.js ./
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
