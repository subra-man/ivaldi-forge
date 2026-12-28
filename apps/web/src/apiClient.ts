export interface Citation {
  id: string;
  documentId: string;
  title: string;
  snippet: string;
  score: number;
  retrievalMode: 'hybrid-rrf' | 'sparse-bm25' | 'dense-semantic';
  tenantId: string;
}

export interface TrajectoryStep {
  id: string;
  stage: 'plan' | 'retrieve' | 'tool_call' | 'synthesize' | 'verify';
  label: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  detail: string;
  latencyMs: number;
  toolName?: string;
}

export interface AgentRunResult {
  traceparent: string;
  mode: 'demo' | 'live';
  answer: string;
  steps: TrajectoryStep[];
  citations: Citation[];
  tokensUsed: number;
  durationMs: number;
}

export interface SseFrame {
  event: string;
  data: string;
}

export interface ClientConfig {
  baseUrl: string;
  tenantId: string;
  principals: string[];
}

export const TRACEPARENT_PATTERN = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createTraceparent(sampled = true): string {
  let traceId = randomHex(16);
  if (/^0+$/.test(traceId)) {
    traceId = '1'.padStart(32, '0');
  }
  let spanId = randomHex(8);
  if (/^0+$/.test(spanId)) {
    spanId = '1'.padStart(16, '0');
  }
  const flags = sampled ? '01' : '00';
  return `00-${traceId}-${spanId}-${flags}`;
}

export function parseSseChunk(rawChunk: string): { frames: SseFrame[]; remainder: string } {
  const normalized = rawChunk.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: SseFrame[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length > 0) {
      frames.push({ event: eventName, data: dataLines.join('\n') });
    }
  }

  return { frames, remainder };
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function buildDemoCitations(prompt: string, tenantId: string): Citation[] {
  const lower = prompt.toLowerCase();
  const isInfra = lower.includes('helm') || lower.includes('eks') || lower.includes('gke') || lower.includes('cloud');
  const isAcl = lower.includes('acl') || lower.includes('tenant') || lower.includes('security');

  return [
    {
      id: 'cit-rrf-01',
      documentId: isInfra ? 'doc-infra-005' : 'doc-arch-004',
      title: isInfra
        ? 'ADR-0005 Dual-Compute Multi-Cloud Helm & OIDC Canary CD'
        : 'ADR-0004 Dual-Plane Hybrid RAG & Deterministic Evals',
      snippet: isInfra
        ? 'Shared Helm chart targets EKS/GKE with /health and /ready probes; Terraform toggles serverless ECS/Cloud Run cleanly.'
        : 'Pre-scoring ACL filter eliminates unauthorized chunks before Reciprocal Rank Fusion (k=60) merges dense and BM25 rankings.',
      score: 0.94,
      retrievalMode: 'hybrid-rrf',
      tenantId,
    },
    {
      id: 'cit-bm25-02',
      documentId: isAcl ? 'doc-sec-012' : 'doc-contract-001',
      title: isAcl
        ? 'Golden Policy: Zero Cross-Tenant Leakage Gate'
        : 'OpenAPI 3.1 Contract: platform-v1.openapi.json',
      snippet: isAcl
        ? 'CI blocks any merge if acl_leak_rate > 0.0 across synthetic cross-tenant verification probes.'
        : 'POST /v1/agent/stream returns text/event-stream frames correlated by W3C traceparent headers.',
      score: 0.89,
      retrievalMode: 'sparse-bm25',
      tenantId,
    },
    {
      id: 'cit-dense-03',
      documentId: 'doc-eval-009',
      title: 'RAG Triad Quality Budget Specification',
      snippet: 'Deterministic CI enforces context_relevance >= 0.85, groundedness >= 0.90, answer_relevance >= 0.85, and Recall@5 >= 0.90.',
      score: 0.84,
      retrievalMode: 'dense-semantic',
      tenantId,
    },
  ];
}

export function buildDemoRun(prompt: string, config: ClientConfig, traceparent = createTraceparent()): AgentRunResult {
  const safePrompt = prompt.trim();
  const tenantId = config.tenantId.trim() || 'tenant-demo';
  const citations = buildDemoCitations(safePrompt, tenantId);
  const steps: TrajectoryStep[] = [
    {
      id: 'step-1',
      stage: 'plan',
      label: 'Plan & Intent Classification',
      status: 'completed',
      detail: `Classified diagnostic query for ${tenantId} within 3-step trajectory budget.`,
      latencyMs: 42,
    },
    {
      id: 'step-2',
      stage: 'retrieve',
      label: 'ACL-Filtered Hybrid RAG Query',
      status: 'completed',
      toolName: 'rag.hybrid_query',
      detail: `Applied principal filter [${config.principals.join(', ') || 'role:viewer'}], fused dense + BM25 (RRF k=60), returned ${citations.length} citations.`,
      latencyMs: 118,
    },
    {
      id: 'step-3',
      stage: 'synthesize',
      label: 'Grounded Synthesis',
      status: 'completed',
      detail: 'Generated concise answer strictly referencing retrieved document spans.',
      latencyMs: 264,
    },
    {
      id: 'step-4',
      stage: 'verify',
      label: 'Grounding & Contract Check',
      status: 'completed',
      detail: 'Verified citation coverage (3/3 spans), zero ACL violations, and valid W3C traceparent.',
      latencyMs: 19,
    },
  ];

  return {
    traceparent,
    mode: 'demo',
    answer: `Offline deterministic diagnostic response for "${safePrompt}". Pre-scoring ACL filters restricted retrieval to tenant "${tenantId}" before Hybrid RRF (k=60) surfaced ${citations.length} grounded references covering contracts, architecture ADRs, and eval gates.`,
    steps,
    citations,
    tokensUsed: Math.min(1200, 184 + safePrompt.length * 2),
    durationMs: steps.reduce((sum, step) => sum + step.latencyMs, 0),
  };
}

interface RemoteCitation {
  id?: string;
  document_id?: string;
  title?: string;
  snippet?: string;
  score?: number;
  retrieval_mode?: string;
  tenant_id?: string;
}

interface RemoteInvokeResponse {
  answer?: string;
  citations?: RemoteCitation[];
  steps?: TrajectoryStep[];
  tokens_used?: number;
}

function mapRemoteCitation(raw: RemoteCitation, fallbackTenant: string, idx: number): Citation {
  const mode = raw.retrieval_mode;
  const retrievalMode: Citation['retrievalMode'] =
    mode === 'sparse-bm25' || mode === 'dense-semantic' || mode === 'hybrid-rrf'
      ? mode
      : 'hybrid-rrf';
  return {
    id: raw.id ?? `cit-${idx + 1}`,
    documentId: raw.document_id ?? `doc-${idx + 1}`,
    title: raw.title ?? `Source ${idx + 1}`,
    snippet: raw.snippet ?? 'Grounded excerpt returned by platform API.',
    score: typeof raw.score === 'number' ? raw.score : 0.8,
    retrievalMode,
    tenantId: raw.tenant_id ?? fallbackTenant,
  };
}

export async function runAgentDiagnostic(
  prompt: string,
  config: ClientConfig,
  onStep?: (step: TrajectoryStep) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentRunResult> {
  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt) {
    throw new Error('Prompt must not be empty.');
  }

  const traceparent = createTraceparent();
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const startedAt = Date.now();

  if (!baseUrl) {
    const demo = buildDemoRun(trimmedPrompt, config, traceparent);
    if (onStep) {
      for (const step of demo.steps) {
        onStep(step);
      }
    }
    return demo;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
    traceparent,
  };

  const payload = JSON.stringify({
    prompt: trimmedPrompt,
    tenant_id: config.tenantId.trim() || 'tenant-demo',
    principals: config.principals.length > 0 ? config.principals : ['role:viewer'],
  });

  const streamRes = await fetchImpl(`${baseUrl}/v1/agent/stream`, {
    method: 'POST',
    headers,
    body: payload,
  });

  if (!streamRes.ok) {
    throw new Error(`Stream endpoint returned HTTP ${streamRes.status}`);
  }

  const contentType = streamRes.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream') && streamRes.body) {
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const steps: TrajectoryStep[] = [];
    const citations: Citation[] = [];
    let answer = '';
    let tokensUsed = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer);
      buffer = parsed.remainder;

      for (const frame of parsed.frames) {
        try {
          const body = JSON.parse(frame.data) as Record<string, unknown>;
          if (frame.event === 'step') {
            const step = body as unknown as TrajectoryStep;
            steps.push(step);
            onStep?.(step);
          } else if (frame.event === 'citation') {
            citations.push(mapRemoteCitation(body as RemoteCitation, config.tenantId, citations.length));
          } else if (frame.event === 'delta' && typeof body.text === 'string') {
            answer += body.text;
          } else if (frame.event === 'done') {
            if (typeof body.answer === 'string' && !answer) answer = body.answer;
            if (typeof body.tokens_used === 'number') tokensUsed = body.tokens_used;
          }
        } catch {
          if (frame.event === 'delta') {
            answer += frame.data;
          }
        }
      }
    }

    return {
      traceparent,
      mode: 'live',
      answer: answer || 'Stream completed without textual answer payload.',
      steps,
      citations,
      tokensUsed,
      durationMs: Math.max(1, Date.now() - startedAt),
    };
  }

  const json = (await streamRes.json()) as RemoteInvokeResponse;
  const citations = (json.citations ?? []).map((c, idx) => mapRemoteCitation(c, config.tenantId, idx));
  const steps = json.steps ?? [];
  if (onStep) {
    for (const step of steps) {
      onStep(step);
    }
  }

  return {
    traceparent,
    mode: 'live',
    answer: json.answer ?? 'Completed live agent request.',
    steps,
    citations,
    tokensUsed: json.tokens_used ?? 0,
    durationMs: Math.max(1, Date.now() - startedAt),
  };
}
