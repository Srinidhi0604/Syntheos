FROM node:22-alpine
WORKDIR /app
COPY platform/*.mjs platform/
COPY src/main/resources/templates src/main/resources/templates
COPY src/main/resources/static src/main/resources/static
CMD ["node","platform/server.mjs"]
