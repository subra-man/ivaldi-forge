package io.ivaldi.platform.adapters;

import io.ivaldi.platform.domain.PlatformModels.CloudEventEnvelope;
import io.ivaldi.platform.domain.PlatformModels.WorkflowCommand;
import io.ivaldi.platform.domain.PlatformModels.WorkflowReceipt;
import io.ivaldi.platform.ports.AiAssistantPort;
import io.ivaldi.platform.ports.EventBusPort;
import io.ivaldi.platform.ports.StateRepositoryPort;
import jakarta.enterprise.context.ApplicationScoped;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;

@ApplicationScoped
public class InMemoryAdapters implements EventBusPort, StateRepositoryPort, AiAssistantPort {
    private static final int MAX_RECENT_EVENTS = 100;

    private final Deque<CloudEventEnvelope> events = new ConcurrentLinkedDeque<>();
    private final Map<String, WorkflowReceipt> receipts = new ConcurrentHashMap<>();

    @Override
    public void publish(CloudEventEnvelope event) {
        events.addFirst(event);
        while (events.size() > MAX_RECENT_EVENTS) {
            events.pollLast();
        }
    }

    @Override
    public List<CloudEventEnvelope> recentEvents() {
        return List.copyOf(new ArrayList<>(events));
    }

    @Override
    public void saveReceipt(WorkflowReceipt receipt) {
        receipts.put(receipt.executionId(), receipt);
    }

    @Override
    public Optional<WorkflowReceipt> findReceipt(String executionId) {
        return Optional.ofNullable(receipts.get(executionId));
    }

    @Override
    public String summarizeWorkflow(WorkflowCommand command, String traceparent) {
        String topic = (command.prompt() == null || command.prompt().isBlank())
                ? "standard domain workflow"
                : command.prompt().trim();
        return "Deterministic execution accepted for workflow=" + command.workflowId()
                + ", tenant=" + command.tenantId()
                + ", topic=" + topic
                + ", trace=" + traceparent;
    }
}
