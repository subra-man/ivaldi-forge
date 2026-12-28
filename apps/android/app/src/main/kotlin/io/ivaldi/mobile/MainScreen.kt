package io.ivaldi.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                MainScreen()
            }
        }
    }
}

@Composable
fun MainScreen() {
    var state by remember {
        mutableStateOf(
            AgentSessionState(
                prompt = "Summarize Hybrid RRF ACL filtering.",
                tenantId = "tenant-demo",
            ),
        )
    }

    Scaffold { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Ivaldi Forge",
                style = MaterialTheme.typography.headlineSmall,
            )
            Text(
                text = "traceparent: ${state.traceparent ?: "pending"}",
                style = MaterialTheme.typography.labelSmall,
            )

            OutlinedTextField(
                value = state.prompt,
                onValueChange = {
                    state = AgentSessionReducer.reduce(state, AgentSessionEvent.PromptChanged(it))
                },
                label = { Text("Diagnostic Prompt") },
                modifier = Modifier.fillMaxWidth(),
            )

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        val trace = TraceContext.createTraceparent()
                        var next = AgentSessionReducer.reduce(state, AgentSessionEvent.RunStarted(trace))
                        next = AgentSessionReducer.reduce(
                            next,
                            AgentSessionEvent.StepRecorded(
                                TrajectoryStep(
                                    id = "step-1",
                                    stage = StepStage.RETRIEVE,
                                    label = "ACL-Filtered Hybrid RAG",
                                    status = StepStatus.COMPLETED,
                                    detail = "Pre-scoring ACL filter applied for ${next.tenantId}.",
                                    latencyMs = 96,
                                    toolName = "rag.hybrid_query",
                                ),
                            ),
                        )
                        next = AgentSessionReducer.reduce(
                            next,
                            AgentSessionEvent.CitationReceived(
                                Citation(
                                    id = "cit-1",
                                    documentId = "doc-arch-004",
                                    title = "ADR-0004 Hybrid RAG",
                                    snippet = "Pre-scoring ACL filters run before RRF (k=60).",
                                    score = 0.94,
                                    retrievalMode = RetrievalMode.HYBRID_RRF,
                                    tenantId = next.tenantId,
                                ),
                            ),
                        )
                        state = AgentSessionReducer.reduce(
                            next,
                            AgentSessionEvent.RunCompleted(
                                finalAnswer = "Offline demo run completed with grounded citations.",
                                tokensUsed = 188,
                            ),
                        )
                    },
                    enabled = !state.isRunning && state.prompt.isNotBlank(),
                ) {
                    Text(if (state.isRunning) "Streaming..." else "Run Diagnostic")
                }
            }

            if (state.answer.isNotBlank()) {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = state.answer,
                        modifier = Modifier.padding(12.dp),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }

            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(state.steps, key = { it.id }) { step ->
                    Card(modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text("${step.stage.name} — ${step.label}", style = MaterialTheme.typography.titleSmall)
                            Text(step.detail, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                items(state.citations, key = { it.id }) { citation ->
                    Card(modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text("${citation.title} (${citation.score})", style = MaterialTheme.typography.titleSmall)
                            Text(citation.snippet, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}
