import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  buildDemoRun,
  normalizeBaseUrl,
  runAgentDiagnostic,
  type AgentRunResult,
  type ClientConfig,
  type TrajectoryStep,
} from './apiClient.ts';
import './App.css';

const DEFAULT_CONFIG: ClientConfig = {
  baseUrl: '',
  tenantId: 'tenant-demo',
  principals: ['role:engineer', 'tenant:demo'],
};

const SAMPLE_PROMPT = 'Summarize how ACL-pre-filtered Hybrid RRF enforces zero cross-tenant leakage.';

const INITIAL_DEMO: AgentRunResult = buildDemoRun(SAMPLE_PROMPT, DEFAULT_CONFIG);

function formatStageLabel(stage: TrajectoryStep['stage']): string {
  switch (stage) {
    case 'plan':
      return 'PLAN';
    case 'retrieve':
      return 'RAG';
    case 'tool_call':
      return 'TOOL';
    case 'synthesize':
      return 'SYNTH';
    case 'verify':
      return 'GATE';
  }
}

export function App() {
  const [config, setConfig] = useState<ClientConfig>(DEFAULT_CONFIG);
  const [draftBaseUrl, setDraftBaseUrl] = useState(DEFAULT_CONFIG.baseUrl);
  const [draftTenant, setDraftTenant] = useState(DEFAULT_CONFIG.tenantId);
  const [draftPrincipals, setDraftPrincipals] = useState(DEFAULT_CONFIG.principals.join(', '));

  const [prompt, setPrompt] = useState(SAMPLE_PROMPT);
  const [running, setRunning] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AgentRunResult>(INITIAL_DEMO);
  const [liveSteps, setLiveSteps] = useState<TrajectoryStep[]>(INITIAL_DEMO.steps);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.setAttribute('closedby', 'any');
    }
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const openSettings = () => {
    setDraftBaseUrl(config.baseUrl);
    setDraftTenant(config.tenantId);
    setDraftPrincipals(config.principals.join(', '));
    dialogRef.current?.showModal();
  };

  const closeSettings = () => {
    dialogRef.current?.close();
  };

  const handleDialogBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      dialogRef.current?.close();
    }
  };

  const handleSaveSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const principals = draftPrincipals
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    setConfig({
      baseUrl: normalizeBaseUrl(draftBaseUrl),
      tenantId: draftTenant.trim() || 'tenant-demo',
      principals: principals.length > 0 ? principals : ['role:viewer'],
    });
    closeSettings();
  };

  const handleRun = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (running) return;
    setErrorMessage(null);
    setRunning(true);
    setLiveSteps([]);

    const buffered: TrajectoryStep[] = [];
    const flushSteps = () => {
      rafRef.current = null;
      setLiveSteps([...buffered]);
    };

    try {
      const next = await runAgentDiagnostic(prompt, config, (step) => {
        buffered.push(step);
        if (typeof requestAnimationFrame === 'function') {
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(flushSteps);
          }
        } else {
          setLiveSteps([...buffered]);
        }
      });
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setResult(next);
      setLiveSteps(next.steps);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unexpected diagnostic failure.');
    } finally {
      setRunning(false);
    }
  };

  const activeMode = config.baseUrl ? 'LIVE API' : 'OFFLINE DEMO';

  return (
    <div className="forge-shell">
      <header className="forge-header">
        <div className="forge-brand">
          <div className="forge-mark" aria-hidden="true">IF</div>
          <div>
            <h1>Ivaldi Forge</h1>
            <p className="forge-subtitle">Agent &amp; RAG Diagnostic Console</p>
          </div>
        </div>

        <div className="forge-header-meta">
          <span className="pill pill-mode" data-testid="mode-pill">
            {activeMode}
          </span>
          <span
            className="pill pill-trace"
            title="W3C OpenTelemetry traceparent header"
            data-testid="traceparent-pill"
          >
            traceparent: {result.traceparent.slice(0, 26)}…
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={openSettings}
            data-testid="open-settings-btn"
          >
            Endpoint Settings
          </button>
        </div>
      </header>

      <main className="forge-main">
        <section className="panel panel-prompt" aria-labelledby="prompt-heading">
          <div className="panel-head">
            <h2 id="prompt-heading">Diagnostic Prompt</h2>
            <span className="meta-caption">
              tenant: <strong>{config.tenantId}</strong> · principals: {config.principals.join(', ')}
            </span>
          </div>

          <form className="prompt-form" onSubmit={handleRun}>
            <label htmlFor="agent-prompt" className="sr-only">
              Agent prompt
            </label>
            <textarea
              id="agent-prompt"
              name="prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask about hybrid RAG citations, ACL enforcement, or deployment topology…"
              required
            />
            <div className="prompt-actions">
              <div className="run-stats" aria-live="polite">
                <span>Mode: {result.mode.toUpperCase()}</span>
                <span>Tokens: {result.tokensUsed}</span>
                <span>Latency: {result.durationMs} ms</span>
              </div>
              <button
                type="submit"
                className="btn-primary"
                disabled={running || !prompt.trim()}
                data-testid="run-stream-btn"
              >
                {running ? 'Streaming…' : 'Run / Stream'}
              </button>
            </div>
          </form>

          {errorMessage && (
            <div className="error-banner" role="alert">
              {errorMessage}
            </div>
          )}
        </section>

        <div className="forge-grid">
          <section className="panel" aria-labelledby="trajectory-heading">
            <div className="panel-head">
              <h2 id="trajectory-heading">Agent Trajectory</h2>
              <span className="meta-caption">{liveSteps.length} steps</span>
            </div>

            <ol className="trajectory-list" data-testid="trajectory-list">
              {liveSteps.map((step) => (
                <li key={step.id} className={`trajectory-item status-${step.status}`}>
                  <div className="trajectory-top">
                    <span className="stage-chip">{formatStageLabel(step.stage)}</span>
                    <strong>{step.label}</strong>
                    <span className="latency-chip">{step.latencyMs} ms</span>
                  </div>
                  <p className="trajectory-detail">{step.detail}</p>
                  {step.toolName && <code className="tool-chip">tool: {step.toolName}</code>}
                </li>
              ))}
            </ol>
          </section>

          <section className="panel" aria-labelledby="answer-heading">
            <div className="panel-head">
              <h2 id="answer-heading">Synthesized Response</h2>
              <span className="meta-caption">{result.citations.length} citations</span>
            </div>

            <div className="answer-box" data-testid="answer-box">
              <p>{result.answer}</p>
            </div>

            <h3 className="citations-heading">Grounded RAG Citations</h3>
            <ul className="citations-list" data-testid="citations-list">
              {result.citations.map((citation) => (
                <li key={citation.id} className="citation-card" data-testid="citation-chip">
                  <div className="citation-top">
                    <span className="citation-title">{citation.title}</span>
                    <span className="score-badge">{citation.score.toFixed(2)}</span>
                  </div>
                  <p className="citation-snippet">{citation.snippet}</p>
                  <div className="citation-meta">
                    <span className="meta-chip">{citation.retrievalMode}</span>
                    <span className="meta-chip">{citation.documentId}</span>
                    <span className="meta-chip">{citation.tenantId}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>

      <dialog
        ref={dialogRef}
        className="settings-dialog"
        aria-labelledby="settings-title"
        onClick={handleDialogBackdropClick}
        data-testid="settings-dialog"
      >
        <form className="dialog-body" onSubmit={handleSaveSettings}>
          <div className="dialog-head">
            <h2 id="settings-title">Endpoint Settings</h2>
            <button
              type="button"
              className="btn-icon"
              onClick={closeSettings}
              aria-label="Close settings"
              data-testid="close-settings-btn"
            >
              ×
            </button>
          </div>

          <p className="dialog-note">
            Leave the base URL blank to use the deterministic offline demo engine. Configure a live
            OpenAPI 3.1 gateway URL to stream <code>POST /v1/agent/stream</code> with W3C{' '}
            <code>traceparent</code> propagation.
          </p>

          <label className="field">
            <span>API Base URL</span>
            <input
              type="url"
              placeholder="http://localhost:8000"
              value={draftBaseUrl}
              onChange={(e) => setDraftBaseUrl(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Tenant ID</span>
            <input
              type="text"
              required
              value={draftTenant}
              onChange={(e) => setDraftTenant(e.target.value)}
            />
          </label>

          <label className="field">
            <span>ACL Principals (comma-separated)</span>
            <input
              type="text"
              value={draftPrincipals}
              onChange={(e) => setDraftPrincipals(e.target.value)}
            />
          </label>

          <div className="dialog-actions">
            <button type="button" className="btn-secondary" onClick={closeSettings}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" data-testid="save-settings-btn">
              Apply Settings
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

export default App;
