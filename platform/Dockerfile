FROM node:22-alpine
WORKDIR /app
COPY platform/package.json platform/package-lock.json platform/
RUN npm ci --prefix platform --omit=dev --omit=peer --no-audit --no-fund
COPY platform/*.mjs platform/
COPY src/main/resources/templates src/main/resources/templates
COPY src/main/resources/static src/main/resources/static
RUN node platform/compress-static.mjs
CMD ["node","--import","./platform/auth.mjs","platform/server.mjs"]
