# One image: the event API, the investigator and the website, served by one Node process.
FROM docker.io/library/node:24-alpine AS base
RUN npm install -g pnpm@12.30.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/

FROM base AS website
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps/web apps/web
RUN pnpm --filter @golden/web build

FROM base
# pdftotext for the bank documents, tesseract for what customers send
RUN apk add --no-cache poppler-utils tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-ben
RUN pnpm install --frozen-lockfile --prod --filter "@golden/server..."
COPY packages packages
COPY apps/server apps/server
COPY --from=website /app/apps/web/dist apps/web/dist
WORKDIR /app/apps/server
ENV NODE_ENV=production
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:${PORT:-4000}/health || exit 1
CMD ["node", "src/main.ts"]
