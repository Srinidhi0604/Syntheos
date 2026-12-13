FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml ./
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=build /build/target/literature-review-0.1.0.jar app.jar
RUN mkdir -p /app/data
ENV PORT=10000
EXPOSE 10000
CMD ["sh", "-c", "exec java -XX:MaxRAMPercentage=65.0 -jar app.jar --server.address=0.0.0.0 --server.port=${PORT:-10000}"]
