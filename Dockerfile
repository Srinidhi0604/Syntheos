FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml ./
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B -DskipTests package

# Local container use only. The app has no authentication and this image keeps its library in
# /app/data with no volume, so it must not be deployed to a public host (see README, "Security and privacy").
FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=build /build/target/literature-review-0.1.0.jar app.jar
RUN mkdir -p /app/data
ENV PORT=10000
EXPOSE 10000
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=127.0.0.1 --server.port=${PORT:-10000}"]
