import Foundation

public enum RetrievalMode: String, Codable, Sendable, Equatable {
    case hybridRRF = "hybrid-rrf"
    case sparseBM25 = "sparse-bm25"
    case denseSemantic = "dense-semantic"
}

public struct Citation: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let documentId: String
    public let title: String
    public let snippet: String
    public let score: Double
    public let retrievalMode: RetrievalMode
    public let tenantId: String

    public init(
        id: String,
        documentId: String,
        title: String,
        snippet: String,
        score: Double,
        retrievalMode: RetrievalMode,
        tenantId: String
    ) {
        self.id = id
        self.documentId = documentId
        self.title = title
        self.snippet = snippet
        self.score = score
        self.retrievalMode = retrievalMode
        self.tenantId = tenantId
    }
}

public enum StepStage: String, Codable, Sendable, Equatable {
    case plan
    case retrieve
    case toolCall = "tool_call"
    case synthesize
    case verify
}

public enum StepStatus: String, Codable, Sendable, Equatable {
    case pending
    case running
    case completed
    case error
}

public struct TrajectoryStep: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let stage: StepStage
    public let label: String
    public let status: StepStatus
    public let detail: String
    public let latencyMs: Int
    public let toolName: String?

    public init(
        id: String,
        stage: StepStage,
        label: String,
        status: StepStatus,
        detail: String,
        latencyMs: Int,
        toolName: String? = nil
    ) {
        self.id = id
        self.stage = stage
        self.label = label
        self.status = status
        self.detail = detail
        self.latencyMs = latencyMs
        self.toolName = toolName
    }
}

public struct SSEFrame: Sendable, Equatable {
    public let event: String
    public let data: String

    public init(event: String, data: String) {
        self.event = event
        self.data = data
    }
}

public enum TraceContext {
    public static func createTraceparent(sampled: Bool = true) -> String {
        var traceBytes = randomBytes(count: 16)
        if traceBytes.allSatisfy({ $0 == 0 }) {
            traceBytes[15] = 1
        }
        var spanBytes = randomBytes(count: 8)
        if spanBytes.allSatisfy({ $0 == 0 }) {
            spanBytes[7] = 1
        }
        let flags = sampled ? "01" : "00"
        return "00-\(hex(traceBytes))-\(hex(spanBytes))-\(flags)"
    }

    public static func isValid(_ traceparent: String) -> Bool {
        let parts = traceparent.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        guard parts[0] == "00", parts[1].count == 32, parts[2].count == 16, parts[3].count == 2 else {
            return false
        }
        let isLowerHex: (Substring) -> Bool = { segment in
            segment.utf8.allSatisfy { byte in
                (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102)
            }
        }
        guard isLowerHex(parts[1]), isLowerHex(parts[2]), isLowerHex(parts[3]) else {
            return false
        }
        let zeroTrace = parts[1].allSatisfy { $0 == "0" }
        let zeroSpan = parts[2].allSatisfy { $0 == "0" }
        return !zeroTrace && !zeroSpan
    }

    private static func randomBytes(count: Int) -> [UInt8] {
        var rng = SystemRandomNumberGenerator()
        return (0..<count).map { _ in UInt8.random(in: 0...255, using: &rng) }
    }

    private static func hex(_ bytes: [UInt8]) -> String {
        let lookup = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(bytes.count * 2)
        for byte in bytes {
            out.append(lookup[Int(byte >> 4)])
            out.append(lookup[Int(byte & 0x0f)])
        }
        return String(decoding: out, as: UTF8.self)
    }
}

public enum SSEParser {
    public struct ParseResult: Sendable, Equatable {
        public let frames: [SSEFrame]
        public let remainder: String
    }

    public static func parseChunk(_ rawChunk: String) -> ParseResult {
        let normalized = rawChunk.replacingOccurrences(of: "\r\n", with: "\n")
        let blocks = normalized.components(separatedBy: "\n\n")
        let remainder = blocks.last ?? ""
        let completeBlocks = blocks.count > 1 ? Array(blocks.dropLast()) : []

        var frames: [SSEFrame] = []
        for block in completeBlocks where !block.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            var eventName = "message"
            var dataLines: [String] = []

            for line in block.components(separatedBy: "\n") {
                if line.hasPrefix(":") {
                    continue
                } else if line.hasPrefix("event:") {
                    let candidate = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
                    if !candidate.isEmpty {
                        eventName = candidate
                    }
                } else if line.hasPrefix("data:") {
                    var value = String(line.dropFirst(5))
                    if value.hasPrefix(" ") {
                        value.removeFirst()
                    }
                    dataLines.append(value)
                }
            }

            if !dataLines.isEmpty {
                frames.append(SSEFrame(event: eventName, data: dataLines.joined(separator: "\n")))
            }
        }

        return ParseResult(frames: frames, remainder: remainder)
    }
}
