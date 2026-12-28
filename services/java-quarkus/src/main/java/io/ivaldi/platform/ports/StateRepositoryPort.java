package io.ivaldi.platform.ports;

import io.ivaldi.platform.domain.PlatformModels.WorkflowReceipt;
import java.util.Optional;

public interface StateRepositoryPort {
    void saveReceipt(WorkflowReceipt receipt);

    Optional<WorkflowReceipt> findReceipt(String executionId);
}
