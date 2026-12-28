package io.ivaldi.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentSessionStateTest {
    @Test
    fun traceparentMatchesW3cSpec() {
        val sampled = TraceContext.createTraceparent(sampled = true)
        val unsampled = TraceContext.createTraceparent(sampled = false)

        assertTrue(TraceContext.isValid(sampled))
        assertTrue(sampled.endsWith("-01"))
        assertTrue(TraceContext.isValid(unsampled))
        assertTrue(unsampled.endsWith("-00"))
        assertFalse(TraceContext.isValid("invalid-traceparent"))
    }

    @Test
    fun sseParserHandlesPartialChunks() {
        val first = SseParser.parseChunk("event: step\ndata: {\"id\":\"s1\"}\n\nevent: delta\ndata: hel")
        assertEquals(listOf(SseFrame("step", "{\"id\":\"s1\"}")), first.frames)
        assertEquals("event: delta\ndata: hel", first.remainder)

        val second = SseParser.parseChunk("${first.remainder}lo\n\n")
        assertEquals(listOf(SseFrame("delta", "hello")), second.frames)
        assertEquals("", second.remainder)
    }

    @Test
    fun reducerTracksRunLifecycleAndGroundedCitations() {
        val traceparent = TraceContext.createTraceparent()
        var state = AgentSessionState(prompt = "Check ACL isolation", tenantId = "tenant-alpha")

        state = AgentSessionReducer.reduce(state, AgentSessionEvent.RunStarted(traceparent))
        assertTrue(state.isRunning)
        assertEquals(traceparent, state.traceparent)

        val step = TrajectoryStep(
            id = "s1",
            stage = StepStage.RETRIEVE,
            label = "Hybrid RAG Query",
            status = StepStatus.RUNNING,
            detail = "Applying ACL filter",
            latencyMs = 45,
            toolName = "rag.hybrid_query",
        )
        state = AgentSessionReducer.reduce(state, AgentSessionEvent.StepRecorded(step))
        state = AgentSessionReducer.reduce(
            state,
            AgentSessionEvent.StepRecorded(step.copy(status = StepStatus.COMPLETED, latencyMs = 112)),
        )
        assertEquals(1, state.steps.size)
        assertEquals(StepStatus.COMPLETED, state.steps.first().status)

        val citation = Citation(
            id = "c1",
            documentId = "doc-001",
            title = "ADR-0004 Hybrid RAG",
            snippet = "ACL pre-filtering runs before RRF.",
            score = 0.94,
            retrievalMode = RetrievalMode.HYBRID_RRF,
            tenantId = "tenant-alpha",
        )
        state = AgentSessionReducer.reduce(state, AgentSessionEvent.CitationReceived(citation))
        state = AgentSessionReducer.reduce(state, AgentSessionEvent.CitationReceived(citation))
        assertEquals(1, state.citations.size)

        state = AgentSessionReducer.reduce(state, AgentSessionEvent.AnswerDelta("Grounded "))
        state = AgentSessionReducer.reduce(
            state,
            AgentSessionEvent.RunCompleted(finalAnswer = "Grounded answer.", tokensUsed = 256),
        )
        assertFalse(state.isRunning)
        assertEquals("Grounded answer.", state.answer)
        assertEquals(256, state.tokensUsed)
        assertNull(state.errorMessage)
    }

    @Test
    fun reducerRecoversFromErrorsAndResetsCleanly() {
        val traceparent = TraceContext.createTraceparent()
        var state = AgentSessionReducer.reduce(
            AgentSessionState(tenantId = "tenant-beta"),
            AgentSessionEvent.RunStarted(traceparent),
        )
        state = AgentSessionReducer.reduce(state, AgentSessionEvent.RunFailed("Gateway timeout"))
        assertFalse(state.isRunning)
        assertEquals("Gateway timeout", state.errorMessage)

        state = AgentSessionReducer.reduce(state, AgentSessionEvent.ClearError)
        assertNull(state.errorMessage)

        state = AgentSessionReducer.reduce(state, AgentSessionEvent.Reset)
        assertEquals("tenant-beta", state.tenantId)
        assertTrue(state.steps.isEmpty())
        assertTrue(state.citations.isEmpty())
    }
}
