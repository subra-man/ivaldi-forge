package io.ivaldi.mobile

import java.security.SecureRandom

data class Citation(
    val id: String,
    val documentId: String,
    val title: String,
    val snippet: String,
    val score: Double,
    val retrievalMode: RetrievalMode,
    val tenantId: String,
)

enum class RetrievalMode(val wireName: String) {
    HYBRID_RRF("hybrid-rrf"),
    SPARSE_BM25("sparse-bm25"),
    DENSE_SEMANTIC("dense-semantic"),
}

enum class StepStage {
    PLAN,
    RETRIEVE,
    TOOL_CALL,
    SYNTHESIZE,
    VERIFY,
}

enum class StepStatus {
    PENDING,
    RUNNING,
    COMPLETED,
    ERROR,
}

data class TrajectoryStep(
    val id: String,
    val stage: StepStage,
    val label: String,
    val status: StepStatus,
    val detail: String,
    val latencyMs: Long,
    val toolName: String? = null,
)

data class SseFrame(
    val event: String,
    val data: String,
)

object TraceContext {
    private val rng = SecureRandom()
    val TRACEPARENT_REGEX = Regex("^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$")

    fun createTraceparent(sampled: Boolean = true): String {
        val traceBytes = ByteArray(16).also { rng.nextBytes(it) }
        val spanBytes = ByteArray(8).also { rng.nextBytes(it) }
        if (traceBytes.all { it == 0.toByte() }) traceBytes[15] = 1
        if (spanBytes.all { it == 0.toByte() }) spanBytes[7] = 1
        val flags = if (sampled) "01" else "00"
        return "00-${traceBytes.toHex()}-${spanBytes.toHex()}-$flags"
    }

    fun isValid(traceparent: String): Boolean = TRACEPARENT_REGEX.matches(traceparent)

    private fun ByteArray.toHex(): String = joinToString(separator = "") { "%02x".format(it) }
}

object SseParser {
    data class ParseResult(
        val frames: List<SseFrame>,
        val remainder: String,
    )

    fun parseChunk(rawChunk: String): ParseResult {
        val normalized = rawChunk.replace("\r\n", "\n")
        val blocks = normalized.split("\n\n")
        val remainder = blocks.lastOrNull().orEmpty()
        val completeBlocks = if (blocks.size > 1) blocks.dropLast(1) else emptyList()

        val frames = buildList {
            for (block in completeBlocks) {
                if (block.isBlank()) continue
                var eventName = "message"
                val dataLines = mutableListOf<String>()

                for (line in block.split("\n")) {
                    when {
                        line.startsWith(":") -> continue
                        line.startsWith("event:") -> {
                            val candidate = line.removePrefix("event:").trim()
                            if (candidate.isNotEmpty()) eventName = candidate
                        }
                        line.startsWith("data:") -> {
                            dataLines += line.removePrefix("data:").trimStart()
                        }
                    }
                }

                if (dataLines.isNotEmpty()) {
                    add(SseFrame(event = eventName, data = dataLines.joinToString("\n")))
                }
            }
        }

        return ParseResult(frames = frames, remainder = remainder)
    }
}
