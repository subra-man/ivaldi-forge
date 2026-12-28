import Testing
@testable import IvaldiCore

struct AgentSessionStoreTests {
    @Test func traceparentFormatAndValidation() {
        let sampled = TraceContext.createTraceparent(sampled: true)
        let unsampled = TraceContext.createTraceparent(sampled: false)

        #expect(TraceContext.isValid(sampled))
        #expect(sampled.hasSuffix("-01"))
        #expect(TraceContext.isValid(unsampled))
        #expect(unsampled.hasSuffix("-00"))
        #expect(!TraceContext.isValid("invalid"))
        #expect(!TraceContext.isValid("00-00000000000000000000000000000000-0000000000000001-01"))
    }

    @Test func sseParserHandlesPartialFrames() {
        let first = SSEParser.parseChunk("event: step\ndata: {\"id\":\"s1\"}\n\nevent: delta\ndata: hel")
        #expect(first.frames == [SSEFrame(event: "step", data: "{\"id\":\"s1\"}")])
        #expect(first.remainder == "event: delta\ndata: hel")

        let second = SSEParser.parseChunk("\(first.remainder)lo\n\n")
        #expect(second.frames == [SSEFrame(event: "delta", data: "hello")])
        #expect(second.remainder == "")
    }

    @Test func reducerRejectsInvalidTraceparentAndRecovers() {
        let initial = AgentSessionState(tenantId: "tenant-alpha")
        let invalid = AgentSessionReducer.reduce(initial, event: .runStarted(traceparent: "bad"))
        #expect(!invalid.isRunning)
        #expect(invalid.errorMessage != nil)

        let cleared = AgentSessionReducer.reduce(invalid, event: .clearError)
        #expect(cleared.errorMessage == nil)
    }

    @Test func storeRunsOfflineDemoAndPreservesTenant() async {
        let store = AgentSessionStore(initialState: AgentSessionState(tenantId: "tenant-gamma"))
        let state = await store.runOfflineDemo(prompt: "Check ACL isolation")

        #expect(!state.isRunning)
        #expect(state.traceparent != nil)
        #expect(TraceContext.isValid(state.traceparent ?? ""))
        #expect(state.steps.count == 1)
        #expect(state.citations.count == 1)
        #expect(state.citations.first?.tenantId == "tenant-gamma")
        #expect(state.tokensUsed > 0)
    }
}
