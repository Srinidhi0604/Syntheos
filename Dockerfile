FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml ./
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B -DskipTests package

# Standalone runs bind to localhost. Render starts the public showcase profile.
FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=build /build/target/literature-review-0.1.0.jar app.jar
RUN mkdir -p /app/data
ENV PORT=10000
EXPOSE 10000
CMD ["sh", "-c", "if [ -n \"${RENDER_EXTERNAL_URL:-}\" ]; then exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --spring.profiles.active=showcase --server.address=0.0.0.0 --server.port=${PORT:-10000}; fi; exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=127.0.0.1 --server.port=${PORT:-10000}"]
