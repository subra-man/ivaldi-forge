package io.ivaldi.platform.ports;

import io.ivaldi.platform.domain.PlatformModels.WorkflowCommand;

public interface AiAssistantPort {
    String summarizeWorkflow(WorkflowCommand command, String traceparent);
}
