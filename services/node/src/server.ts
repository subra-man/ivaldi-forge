import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createDefaultMcpToolRegistry } from './mcpRegistry.ts';
import type {
  A2aAgentCard,
  AgentStreamRequest,
  AgentUpstreamPort,
  McpToolRegistryPort,
  SseChunk,
} from './ports.ts';

const TRACEPARENT_PATTERN = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
const ALL_ZERO_TRACE = /^00-0{32}-/;
const ALL_ZERO_SPAN = /-[0]{16}-[0-9a-f]{2}$/;
const MAX_BODY_BYTES = 64 * 1024;

export interface GatewayOptions {
  registry?: McpToolRegistryPort;
  upstream?: AgentUpstreamPort;
  serviceUrl?: string;
}

export function generateTraceparent(): string {
  const traceId = randomBytes(16).toString('hex');
  const spanId = randomBytes(8).toString('hex');
  return `00-${traceId}-${spanId}-01`;
}

export function isValidTraceparent(value: string): boolean {
  return (
    TRACEPARENT_PATTERN.test(value) &&
    !ALL_ZERO_TRACE.test(value) &&
    !ALL_ZERO_SPAN.test(value)
  );
}

export function resolveTraceparent(headerValue: string | string[] | undefined): {
  value: string;
  valid: boolean;
} {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (raw === undefined || raw.trim() === '') {
    return { value: generateTraceparent(), valid: true };
  }
  const normalized = raw.trim().toLowerCase();
  if (!isValidTraceparent(normalized)) {
    return { value: normalized, valid: false };
  }
  return { value: normalized, valid: true };
}

export class DeterministicAgentUpstream implements AgentUpstreamPort {
  async *stream(request: AgentStreamRequest, signal?: AbortSignal): AsyncIterable<SseChunk> {
    const words = [
      'Acknowledged.',
      'Querying',
      'hybrid',
      'context',
      'for',
      request.tenantId ?? 'default',
      'tenant.',
    ];

    yield {
      id: 'evt-0',
      event: 'meta',
      data: {
        sessionId: request.sessionId ?? 'session-default',
        traceparent: request.traceparent,
        model: 'ivaldi-deterministic-v1',
      },
    };

    for (let i = 0; i < words.length; i += 1) {
      if (signal?.aborted) {
        return;
      }
      const token = words[i] ?? '';
      yield {
        id: `evt-${i + 1}`,
        event: 'token',
        data: {
          index: i,
          delta: token,
          traceparent: request.traceparent,
        },
      };
    }

    yield {
      id: `evt-${words.length + 1}`,
      event: 'done',
      data: {
        status: 'completed',
        promptChars: request.prompt.length,
        traceparent: request.traceparent,
      },
    };
  }
}

function writeJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  traceparent?: string,
): void {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload, 'utf8'),
    'cache-control': 'no-store',
  };
  if (traceparent) {
    headers['traceparent'] = traceparent;
  }
  res.writeHead(statusCode, headers);
  res.end(payload);
}

function formatSseChunk(chunk: SseChunk): string {
  return `id: ${chunk.id}\nevent: ${chunk.event}\ndata: ${JSON.stringify(chunk.data)}\n\n`;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw.length === 0) {
    return {};
  }

  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

function buildAgentCard(serviceUrl: string): A2aAgentCard {
  return {
    name: 'ivaldi-node-gateway',
    description: 'Ivaldi Forge streaming SSE BFF gateway and pinned MCP tool server.',
    version: '1.0.0',
    url: serviceUrl,
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    skills: [
      {
        id: 'agent-sse-stream',
        name: 'Agent SSE Streaming',
        description: 'Streams token and metadata events over text/event-stream with W3C trace propagation.',
        tags: ['sse', 'streaming', 'a2a', 'mcp'],
      },
      {
        id: 'mcp-tool-discovery',
        name: 'Pinned MCP Tool Discovery',
        description: 'Exposes SHA-256 schema-pinned MCP tools constrained to fewer than 8 flat parameters.',
        tags: ['mcp', 'tools', 'security'],
      },
    ],
    authentication: {
      schemes: ['bearer'],
    },
  };
}

export function createGatewayServer(options: GatewayOptions = {}): Server {
  const registry = options.registry ?? createDefaultMcpToolRegistry();
  const upstream = options.upstream ?? new DeterministicAgentUpstream();
  const serviceUrl = options.serviceUrl ?? process.env.SERVICE_PUBLIC_URL ?? 'http://localhost:8080';

  return createServer((req, res) => {
    void handleRequest(req, res, registry, upstream, serviceUrl);
  });
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  registry: McpToolRegistryPort,
  upstream: AgentUpstreamPort,
  serviceUrl: string,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;
  const trace = resolveTraceparent(req.headers['traceparent']);

  if (method === 'GET' && pathname === '/health') {
    writeJson(res, 200, { status: 'ok' }, trace.valid ? trace.value : undefined);
    return;
  }

  if (method === 'GET' && pathname === '/ready') {
    writeJson(res, 200, { status: 'ready' }, trace.valid ? trace.value : undefined);
    return;
  }

  if (method === 'GET' && pathname === '/.well-known/agent.json') {
    writeJson(res, 200, buildAgentCard(serviceUrl), trace.valid ? trace.value : undefined);
    return;
  }

  if (method === 'GET' && pathname === '/mcp/tools') {
    writeJson(
      res,
      200,
      {
        protocol: 'mcp',
        max_params: 7,
        tools: registry.list(),
      },
      trace.valid ? trace.value : undefined,
    );
    return;
  }

  if (method === 'POST' && pathname === '/v1/agent/stream') {
    if (!trace.valid) {
      writeJson(res, 400, {
        error: 'invalid_traceparent',
        message: 'traceparent header must follow W3C format 00-<32hex>-<16hex>-<2hex>',
      });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const code = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      writeJson(res, code, { error: 'invalid_body', message: 'Expected a valid JSON object body' }, trace.value);
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (prompt.length === 0) {
      writeJson(res, 400, { error: 'missing_prompt', message: 'prompt must be a non-empty string' }, trace.value);
      return;
    }

    const streamRequest: AgentStreamRequest = {
      prompt,
      sessionId: typeof body.session_id === 'string' ? body.session_id : undefined,
      tenantId: typeof body.tenant_id === 'string' ? body.tenant_id : undefined,
      traceparent: trace.value,
    };

    const controller = new AbortController();
    req.on('close', () => {
      controller.abort();
    });

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      traceparent: trace.value,
    });

    try {
      for await (const chunk of upstream.stream(streamRequest, controller.signal)) {
        if (res.writableEnded || controller.signal.aborted) {
          break;
        }
        res.write(formatSseChunk(chunk));
      }
    } catch {
      if (!res.writableEnded) {
        res.write(
          formatSseChunk({
            id: 'evt-error',
            event: 'error',
            data: { message: 'upstream_stream_error', traceparent: trace.value },
          }),
        );
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  writeJson(res, 404, { error: 'not_found', path: pathname }, trace.valid ? trace.value : undefined);
}

export function startServer(port = Number(process.env.PORT ?? 8080)): Server {
  const server = createGatewayServer();
  server.listen(port, '0.0.0.0', () => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr !== null ? addr.port : port;
    process.stdout.write(`ivaldi-node-gateway listening on :${boundPort}\n`);
  });

  const shutdown = (signal: string) => {
    process.stdout.write(`received ${signal}, shutting down gracefully\n`);
    server.close((err) => {
      process.exit(err ? 1 : 0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 10_000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return server;
}

const isEntrypoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  startServer();
}
