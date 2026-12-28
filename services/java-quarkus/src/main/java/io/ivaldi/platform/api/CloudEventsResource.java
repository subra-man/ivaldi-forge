package io.ivaldi.platform.api;

import io.ivaldi.platform.domain.PlatformModels.CloudEventEnvelope;
import io.ivaldi.platform.domain.PlatformModels.EventReceipt;
import io.ivaldi.platform.domain.PlatformModels.WorkflowCommand;
import io.ivaldi.platform.domain.PlatformModels.WorkflowReceipt;
import io.ivaldi.platform.ports.AiAssistantPort;
import io.ivaldi.platform.ports.EventBusPort;
import io.ivaldi.platform.ports.StateRepositoryPort;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

@Path("/v1")
@Consumes(MediaType.APPLICATION_JSON)
@Produces(MediaType.APPLICATION_JSON)
public class CloudEventsResource {
    private static final String TRACEPARENT_HEADER = "traceparent";
    private static final Pattern TRACEPARENT_PATTERN = Pattern.compile("^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$");
    private static final Pattern ALL_ZERO_TRACE = Pattern.compile("^00-0{32}-.*");
    private static final Pattern ALL_ZERO_SPAN = Pattern.compile(".*-0{16}-[0-9a-f]{2}$");
    private static final SecureRandom RANDOM = new SecureRandom();

    @Inject
    EventBusPort eventBus;

    @Inject
    StateRepositoryPort stateRepository;

    @Inject
    AiAssistantPort aiAssistant;

    @POST
    @Path("/events")
    public Response ingestEvent(
            CloudEventEnvelope event,
            @HeaderParam(TRACEPARENT_HEADER) String headerTraceparent
    ) {
        if (event == null) {
            return badRequest("invalid_cloudevent", "Request body must be a valid CloudEvent JSON object");
        }
        if (!"1.0".equals(event.specversion())) {
            return badRequest("invalid_specversion", "CloudEvent specversion must be '1.0'");
        }
        if (isBlank(event.id()) || isBlank(event.source()) || isBlank(event.type())
                || isBlank(event.time()) || isBlank(event.datacontenttype())) {
            return badRequest(
                    "missing_required_fields",
                    "CloudEvent requires specversion, id, source, type, time, and datacontenttype"
            );
        }

        String rawTrace = !isBlank(headerTraceparent) ? headerTraceparent : event.traceparent();
        if (isBlank(rawTrace)) {
            return badRequest(
                    "missing_traceparent",
                    "CloudEvent requires a valid W3C traceparent header or envelope field"
            );
        }
        String traceparent = rawTrace.trim().toLowerCase(Locale.ROOT);
        if (!isValidTraceparent(traceparent)) {
            return badRequest(
                    "invalid_traceparent",
                    "traceparent must match W3C format 00-<32hex>-<16hex>-<2hex>"
            );
        }

        CloudEventEnvelope normalized = event.withTraceparent(traceparent);
        eventBus.publish(normalized);

        EventReceipt receipt = new EventReceipt(
                "accepted",
                normalized.id(),
                normalized.type(),
                traceparent,
                Instant.now().toString()
        );
        return Response.accepted(receipt)
                .header(TRACEPARENT_HEADER, traceparent)
                .build();
    }

    @GET
    @Path("/events")
    public Response listEvents() {
        List<CloudEventEnvelope> recent = eventBus.recentEvents();
        return Response.ok(Map.of("count", recent.size(), "events", recent)).build();
    }

    @POST
    @Path("/workflows/execute")
    public Response executeWorkflow(
            WorkflowCommand command,
            @HeaderParam(TRACEPARENT_HEADER) String headerTraceparent
    ) {
        if (command == null || isBlank(command.workflowId()) || isBlank(command.tenantId())) {
            return badRequest("invalid_workflow_command", "workflowId and tenantId are required");
        }

        String rawTrace = !isBlank(headerTraceparent) ? headerTraceparent : command.traceparent();
        String traceparent;
        if (isBlank(rawTrace)) {
            traceparent = generateTraceparent();
        } else {
            traceparent = rawTrace.trim().toLowerCase(Locale.ROOT);
            if (!isValidTraceparent(traceparent)) {
                return badRequest(
                        "invalid_traceparent",
                        "traceparent must match W3C format 00-<32hex>-<16hex>-<2hex>"
                );
            }
        }

        String executionId = "wf-" + UUID.randomUUID();
        String executedAt = Instant.now().toString();
        String summary = aiAssistant.summarizeWorkflow(command, traceparent);

        WorkflowReceipt receipt = new WorkflowReceipt(
                executionId,
                command.workflowId(),
                command.tenantId(),
                "accepted",
                summary,
                traceparent,
                executedAt
        );
        stateRepository.saveReceipt(receipt);

        CloudEventEnvelope event = new CloudEventEnvelope(
                "1.0",
                "evt-" + UUID.randomUUID(),
                "urn:ivaldi:service:java-quarkus",
                "workflow.executed.v1",
                executedAt,
                MediaType.APPLICATION_JSON,
                traceparent,
                Map.of(
                        "executionId", executionId,
                        "workflowId", command.workflowId(),
                        "tenantId", command.tenantId()
                )
        );
        eventBus.publish(event);

        return Response.accepted(receipt)
                .header(TRACEPARENT_HEADER, traceparent)
                .build();
    }

    private static Response badRequest(String error, String message) {
        return Response.status(Response.Status.BAD_REQUEST)
                .entity(Map.of("error", error, "message", message))
                .build();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static boolean isValidTraceparent(String value) {
        return TRACEPARENT_PATTERN.matcher(value).matches()
                && !ALL_ZERO_TRACE.matcher(value).matches()
                && !ALL_ZERO_SPAN.matcher(value).matches();
    }

    private static String generateTraceparent() {
        byte[] traceBytes = new byte[16];
        byte[] spanBytes = new byte[8];
        RANDOM.nextBytes(traceBytes);
        RANDOM.nextBytes(spanBytes);
        return "00-" + toHex(traceBytes) + "-" + toHex(spanBytes) + "-01";
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
