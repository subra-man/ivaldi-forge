package io.ivaldi.mobile

data class AgentSessionState(
    val prompt: String = "",
    val tenantId: String = "tenant-demo",
    val isRunning: Boolean = false,
    val traceparent: String? = null,
    val steps: List<TrajectoryStep> = emptyList(),
    val citations: List<Citation> = emptyList(),
    val answer: String = "",
    val tokensUsed: Int = 0,
    val errorMessage: String? = null,
)

sealed interface AgentSessionEvent {
    data class PromptChanged(val prompt: String) : AgentSessionEvent
    data class TenantChanged(val tenantId: String) : AgentSessionEvent
    data class RunStarted(val traceparent: String) : AgentSessionEvent
    data class StepRecorded(val step: TrajectoryStep) : AgentSessionEvent
    data class CitationReceived(val citation: Citation) : AgentSessionEvent
    data class AnswerDelta(val text: String) : AgentSessionEvent
    data class RunCompleted(val finalAnswer: String, val tokensUsed: Int) : AgentSessionEvent
    data class RunFailed(val message: String) : AgentSessionEvent
    data object ClearError : AgentSessionEvent
    data object Reset : AgentSessionEvent
}

object AgentSessionReducer {
    fun reduce(state: AgentSessionState, event: AgentSessionEvent): AgentSessionState = when (event) {
        is AgentSessionEvent.PromptChanged -> state.copy(prompt = event.prompt)

        is AgentSessionEvent.TenantChanged -> state.copy(
            tenantId = event.tenantId.trim().ifEmpty { "tenant-demo" },
        )

        is AgentSessionEvent.RunStarted -> {
            require(TraceContext.isValid(event.traceparent)) {
                "Invalid W3C traceparent header: ${event.traceparent}"
            }
            state.copy(
                isRunning = true,
                traceparent = event.traceparent,
                steps = emptyList(),
                citations = emptyList(),
                answer = "",
                tokensUsed = 0,
                errorMessage = null,
            )
        }

        is AgentSessionEvent.StepRecorded -> {
            val updatedSteps = state.steps
                .filterNot { it.id == event.step.id }
                .plus(event.step)
            state.copy(steps = updatedSteps)
        }

        is AgentSessionEvent.CitationReceived -> {
            val alreadyPresent = state.citations.any { it.id == event.citation.id }
            if (alreadyPresent) state else state.copy(citations = state.citations + event.citation)
        }

        is AgentSessionEvent.AnswerDelta -> state.copy(answer = state.answer + event.text)

        is AgentSessionEvent.RunCompleted -> state.copy(
            isRunning = false,
            answer = event.finalAnswer.ifBlank { state.answer },
            tokensUsed = event.tokensUsed.coerceAtLeast(0),
            errorMessage = null,
        )

        is AgentSessionEvent.RunFailed -> state.copy(
            isRunning = false,
            errorMessage = event.message.ifBlank { "Agent request failed." },
        )

        AgentSessionEvent.ClearError -> state.copy(errorMessage = null)

        AgentSessionEvent.Reset -> AgentSessionState(tenantId = state.tenantId)
    }
}
