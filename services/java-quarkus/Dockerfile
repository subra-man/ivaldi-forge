FROM maven:3.9-eclipse-temurin-21 AS builder

WORKDIR /build
COPY pom.xml ./
RUN mvn -B -q dependency:go-offline

COPY src ./src
RUN mvn -B package -DskipTests

FROM eclipse-temurin:21-jre-alpine AS runtime

RUN addgroup -g 10001 -S ivaldi && adduser -u 10001 -S ivaldi -G ivaldi

WORKDIR /app
COPY --from=builder --chown=10001:10001 /build/target/quarkus-app/lib/ /app/lib/
COPY --from=builder --chown=10001:10001 /build/target/quarkus-app/*.jar /app/
COPY --from=builder --chown=10001:10001 /build/target/quarkus-app/app/ /app/app/
COPY --from=builder --chown=10001:10001 /build/target/quarkus-app/quarkus/ /app/quarkus/

USER 10001
EXPOSE 8080

ENV JAVA_OPTS="-Dquarkus.http.host=0.0.0.0 -Djava.util.logging.manager=org.jboss.logmanager.LogManager"
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/quarkus-run.jar"]
