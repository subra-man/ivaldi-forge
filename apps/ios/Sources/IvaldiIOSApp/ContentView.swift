#if canImport(SwiftUI)
import IvaldiCore
import SwiftUI

struct ContentView: View {
    @State private var state = AgentSessionState(
        prompt: "Summarize Hybrid RRF ACL filtering.",
        tenantId: "tenant-demo"
    )
    private let store = AgentSessionStore()

    var body: some View {
        NavigationStack {
            List {
                Section("Diagnostic Prompt") {
                    TextField("Enter prompt", text: $state.prompt)
                    Button("Run Diagnostic") {
                        Task {
                            let updated = await store.runOfflineDemo(prompt: state.prompt)
                            state = updated
                        }
                    }
                    .disabled(state.prompt.trimmingCharacters(in: .whitespaces).isEmpty)
                }

                Section("Trace Context") {
                    Text(state.traceparent ?? "pending")
                        .font(.footnote.monospaced())
                }

                if !state.answer.isEmpty {
                    Section("Response") {
                        Text(state.answer)
                    }
                }

                Section("Trajectory") {
                    ForEach(state.steps) { step in
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(step.stage.rawValue.uppercased()) — \(step.label)")
                                .font(.headline)
                            Text(step.detail)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                Section("Grounded Citations") {
                    ForEach(state.citations) { citation in
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(citation.title) (\(String(format: "%.2f", citation.score)))")
                                .font(.headline)
                            Text(citation.snippet)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("Ivaldi Forge")
        }
    }
}
#endif
