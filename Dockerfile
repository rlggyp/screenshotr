FROM oven/bun:debian

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    fonts-liberation \
    fonts-noto-color-emoji \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

WORKDIR /app

COPY package.json bun.lock* ./
RUN bun install --production --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production
ENV PORT=12000
ENV SCREENSHOTS_DIR=/assets/screenshots
RUN mkdir -p /assets/screenshots && chown -R bun:bun /assets

USER bun

EXPOSE 12000

CMD ["bun", "run", "src/index.ts"]
