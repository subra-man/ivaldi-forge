package io.ivaldi.platform.ports;

import io.ivaldi.platform.domain.PlatformModels.CloudEventEnvelope;
import java.util.List;

public interface EventBusPort {
    void publish(CloudEventEnvelope event);

    List<CloudEventEnvelope> recentEvents();
}
