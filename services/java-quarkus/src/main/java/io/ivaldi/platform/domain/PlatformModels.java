package io.ivaldi.platform.domain;

import java.util.Collections;
import java.util.Map;

public final class PlatformModels {
    private PlatformModels() {
    }

    public record HealthStatus(String status) {
    }

    public record CloudEventEnvelope(
            String specversion,
            String id,
            String source,
            String type,
            String time,
            String datacontenttype,
            String traceparent,
            Map<String, Object> data
    ) {
        public CloudEventEnvelope withTraceparent(String resolvedTraceparent) {
            Map<String, Object> safeData = data == null ? Collections.emptyMap() : data;
            return new CloudEventEnvelope(
                    specversion,
                    id,
                    source,
                    type,
                    time,
                    datacontenttype,
                    resolvedTraceparent,
                    safeData
            );
        }
    }

    public record EventReceipt(
            String status,
            String id,
            String type,
            String traceparent,
            String receivedAt
    ) {
    }

    public record WorkflowCommand(
            String workflowId,
            String tenantId,
            String correlationId,
            String prompt,
            String traceparent,
            Map<String, Object> input
    ) {
    }

    public record WorkflowReceipt(
            String executionId,
            String workflowId,
            String tenantId,
            String status,
            String summary,
            String traceparent,
            String executedAt
    ) {
    }
}
