import Foundation

public struct AgentSessionState: Sendable, Equatable {
    public var prompt: String
    public var tenantId: String
    public var isRunning: Bool
    public var traceparent: String?
    public var steps: [TrajectoryStep]
    public var citations: [Citation]
    public var answer: String
    public var tokensUsed: Int
    public var errorMessage: String?

    public init(
        prompt: String = "",
        tenantId: String = "tenant-demo",
        isRunning: Bool = false,
        traceparent: String? = nil,
        steps: [TrajectoryStep] = [],
        citations: [Citation] = [],
        answer: String = "",
        tokensUsed: Int = 0,
        errorMessage: String? = nil
    ) {
        self.prompt = prompt
        self.tenantId = tenantId
        self.isRunning = isRunning
        self.traceparent = traceparent
        self.steps = steps
        self.citations = citations
        self.answer = answer
        self.tokensUsed = tokensUsed
        self.errorMessage = errorMessage
    }
}

public enum AgentSessionEvent: Sendable, Equatable {
    case promptChanged(String)
    case tenantChanged(String)
    case runStarted(traceparent: String)
    case stepRecorded(TrajectoryStep)
    case citationReceived(Citation)
    case answerDelta(String)
    case runCompleted(finalAnswer: String, tokensUsed: Int)
    case runFailed(String)
    case clearError
    case reset
}

public enum AgentSessionReducer {
    public static func reduce(_ state: AgentSessionState, event: AgentSessionEvent) -> AgentSessionState {
        var next = state
        switch event {
        case .promptChanged(let prompt):
            next.prompt = prompt

        case .tenantChanged(let tenant):
            let trimmed = tenant.trimmingCharacters(in: .whitespacesAndNewlines)
            next.tenantId = trimmed.isEmpty ? "tenant-demo" : trimmed

        case .runStarted(let traceparent):
            guard TraceContext.isValid(traceparent) else {
                next.isRunning = false
                next.errorMessage = "Invalid W3C traceparent header."
                return next
            }
            next.isRunning = true
            next.traceparent = traceparent
            next.steps = []
            next.citations = []
            next.answer = ""
            next.tokensUsed = 0
            next.errorMessage = nil

        case .stepRecorded(let step):
            next.steps.removeAll { $0.id == step.id }
            next.steps.append(step)

        case .citationReceived(let citation):
            if !next.citations.contains(where: { $0.id == citation.id }) {
                next.citations.append(citation)
            }

        case .answerDelta(let text):
            next.answer += text

        case .runCompleted(let finalAnswer, let tokensUsed):
            next.isRunning = false
            if !finalAnswer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                next.answer = finalAnswer
            }
            next.tokensUsed = max(0, tokensUsed)
            next.errorMessage = nil

        case .runFailed(let message):
            next.isRunning = false
            let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
            next.errorMessage = trimmed.isEmpty ? "Agent request failed." : trimmed

        case .clearError:
            next.errorMessage = nil

        case .reset:
            next = AgentSessionState(tenantId: state.tenantId)
        }
        return next
    }
}

public actor AgentSessionStore {
    public private(set) var state: AgentSessionState

    public init(initialState: AgentSessionState = AgentSessionState()) {
        self.state = initialState
    }

    @discardableResult
    public func send(_ event: AgentSessionEvent) -> AgentSessionState {
        state = AgentSessionReducer.reduce(state, event: event)
        return state
    }

    @discardableResult
    public func runOfflineDemo(prompt: String? = nil) -> AgentSessionState {
        if let prompt {
            send(.promptChanged(prompt))
        }
        let trace = TraceContext.createTraceparent()
        send(.runStarted(traceparent: trace))
        send(.stepRecorded(
            TrajectoryStep(
                id: "step-1",
                stage: .retrieve,
                label: "ACL-Filtered Hybrid RAG",
                status: .completed,
                detail: "Pre-scoring ACL filter applied for \(state.tenantId).",
                latencyMs: 92,
                toolName: "rag.hybrid_query"
            )
        ))
        send(.citationReceived(
            Citation(
                id: "cit-1",
                documentId: "doc-arch-004",
                title: "ADR-0004 Hybrid RAG",
                snippet: "Pre-scoring ACL filters eliminate unauthorized chunks before RRF (k=60).",
                score: 0.94,
                retrievalMode: .hybridRRF,
                tenantId: state.tenantId
            )
        ))
        return send(.runCompleted(
            finalAnswer: "Offline demo completed with grounded citations for \(state.tenantId).",
            tokensUsed: 184
        ))
    }
}
