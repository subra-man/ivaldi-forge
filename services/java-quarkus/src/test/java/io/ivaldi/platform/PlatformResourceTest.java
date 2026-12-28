package io.ivaldi.platform;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.notNullValue;

import io.quarkus.test.junit.QuarkusTest;
import io.restassured.http.ContentType;
import org.junit.jupiter.api.Test;

@QuarkusTest
class PlatformResourceTest {
    private static final String VALID_TRACEPARENT =
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

    @Test
    void healthAndReadyReturnOk() {
        given()
                .when().get("/health")
                .then()
                .statusCode(200)
                .body("status", equalTo("ok"));

        given()
                .when().get("/ready")
                .then()
                .statusCode(200)
                .body("status", equalTo("ready"));
    }

    @Test
    void acceptsValidCloudEventAndPropagatesTraceparent() {
        String payload = """
                {
                  "specversion": "1.0",
                  "id": "evt-001",
                  "source": "urn:ivaldi:test",
                  "type": "rag.document.ingested.v1",
                  "time": "2026-12-28T23:00:00Z",
                  "datacontenttype": "application/json",
                  "data": {
                    "document_id": "doc-42",
                    "tenant_id": "acme"
                  }
                }
                """;

        given()
                .contentType(ContentType.JSON)
                .header("traceparent", VALID_TRACEPARENT)
                .body(payload)
                .when().post("/v1/events")
                .then()
                .statusCode(202)
                .header("traceparent", equalTo(VALID_TRACEPARENT))
                .body("status", equalTo("accepted"))
                .body("id", equalTo("evt-001"))
                .body("traceparent", equalTo(VALID_TRACEPARENT));

        given()
                .when().get("/v1/events")
                .then()
                .statusCode(200)
                .body("count", greaterThanOrEqualTo(1));
    }

    @Test
    void rejectsInvalidCloudEventAndBadTraceparent() {
        String missingFields = """
                {
                  "specversion": "1.0",
                  "id": "evt-bad"
                }
                """;

        given()
                .contentType(ContentType.JSON)
                .header("traceparent", VALID_TRACEPARENT)
                .body(missingFields)
                .when().post("/v1/events")
                .then()
                .statusCode(400)
                .body("error", equalTo("missing_required_fields"));

        String badTrace = """
                {
                  "specversion": "1.0",
                  "id": "evt-bad-trace",
                  "source": "urn:ivaldi:test",
                  "type": "rag.document.ingested.v1",
                  "time": "2026-12-28T23:00:00Z",
                  "datacontenttype": "application/json",
                  "traceparent": "invalid-trace",
                  "data": {}
                }
                """;

        given()
                .contentType(ContentType.JSON)
                .body(badTrace)
                .when().post("/v1/events")
                .then()
                .statusCode(400)
                .body("error", equalTo("invalid_traceparent"));
    }

    @Test
    void executesWorkflowAndPropagatesTraceparent() {
        String cmd = """
                {
                  "workflowId": "ingest-and-index",
                  "tenantId": "acme",
                  "prompt": "Index release runbook"
                }
                """;

        given()
                .contentType(ContentType.JSON)
                .header("traceparent", VALID_TRACEPARENT)
                .body(cmd)
                .when().post("/v1/workflows/execute")
                .then()
                .statusCode(202)
                .header("traceparent", equalTo(VALID_TRACEPARENT))
                .body("executionId", notNullValue())
                .body("workflowId", equalTo("ingest-and-index"))
                .body("tenantId", equalTo("acme"))
                .body("status", equalTo("accepted"))
                .body("traceparent", equalTo(VALID_TRACEPARENT));
    }
}
