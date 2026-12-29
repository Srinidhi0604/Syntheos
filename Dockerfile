FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml ./
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B -DskipTests package

# The core image is also used by local Compose behind its gateway.
FROM eclipse-temurin:17-jre AS core
WORKDIR /app
COPY --from=build /build/target/literature-review-0.1.0.jar app.jar
RUN mkdir -p /app/data
ENV PORT=10000
EXPOSE 10000
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=127.0.0.1 --server.port=${PORT:-10000}"]

FROM node:22-bookworm-slim AS hosted-gateway
WORKDIR /app
COPY platform/package.json platform/package-lock.json platform/
RUN npm ci --prefix platform --omit=dev --omit=peer --no-audit --no-fund
COPY platform/*.mjs platform/
COPY src/main/resources/templates src/main/resources/templates
COPY src/main/resources/static src/main/resources/static
RUN node platform/compress-static.mjs

FROM core AS hosted
COPY --from=hosted-gateway /usr/local/bin/node /usr/local/bin/node
COPY --from=hosted-gateway /app/ /app/
COPY tools/start-hosted.sh /app/start-hosted.sh
CMD ["bash", "/app/start-hosted.sh"]
