import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { InMemoryMcpToolRegistry, computeSchemaSha256 } from '../src/mcpRegistry.ts';
import type { McpToolInputSchema } from '../src/ports.ts';
import { createGatewayServer } from '../src/server.ts';

const VALID_TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

describe('ivaldi-node-gateway', () => {
  const server = createGatewayServer();
  let baseUrl = '';

  before(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves /health and /ready probes', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { status: 'ok' });

    const readyRes = await fetch(`${baseUrl}/ready`);
    assert.equal(readyRes.status, 200);
    assert.deepEqual(await readyRes.json(), { status: 'ready' });
  });

  it('serves valid A2A agent card at /.well-known/agent.json', async () => {
    const res = await fetch(`${baseUrl}/.well-known/agent.json`);
    assert.equal(res.status, 200);
    const card = (await res.json()) as Record<string, unknown>;
    assert.equal(card.name, 'ivaldi-node-gateway');
    assert.equal(typeof card.description, 'string');
    assert.equal(typeof card.version, 'string');
    assert.equal(typeof card.url, 'string');
    assert.equal(typeof card.capabilities, 'object');
    assert.equal(Array.isArray(card.skills), true);
    assert.equal(typeof card.authentication, 'object');
  });

  it('serves schema-pinned MCP tools with fewer than 8 flat params', async () => {
    const res = await fetch(`${baseUrl}/mcp/tools`);
    assert.equal(res.status, 200);
    const payload = (await res.json()) as {
      max_params: number;
      tools: Array<{
        name: string;
        schema_sha256: string;
        inputSchema: McpToolInputSchema;
      }>;
    };

    assert.equal(payload.max_params, 7);
    assert.ok(payload.tools.length >= 2);
    for (const tool of payload.tools) {
      assert.ok(Object.keys(tool.inputSchema.properties).length < 8);
      assert.match(tool.schema_sha256, /^[0-9a-f]{64}$/);
      assert.equal(tool.schema_sha256, computeSchemaSha256(tool.inputSchema));
    }
  });

  it('enforces < 8 flat parameter ceiling and schema hash verification in MCP registry', () => {
    const registry = new InMemoryMcpToolRegistry();

    assert.throws(() => {
      registry.register({
        name: 'too_many_params',
        description: 'Should be rejected for having 8 parameters.',
        version: '1.0.0',
        inputSchema: {
          type: 'object',
          properties: {
            p1: { type: 'string', description: 'p1' },
            p2: { type: 'string', description: 'p2' },
            p3: { type: 'string', description: 'p3' },
            p4: { type: 'string', description: 'p4' },
            p5: { type: 'string', description: 'p5' },
            p6: { type: 'string', description: 'p6' },
            p7: { type: 'string', description: 'p7' },
            p8: { type: 'string', description: 'p8' },
          },
          additionalProperties: false,
        },
      });
    }, /exceeding the ceiling of 7/);

    assert.throws(() => {
      registry.register({
        name: 'bad_hash_pin',
        description: 'Should reject mismatched schema hash.',
        version: '1.0.0',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'search term' },
          },
          additionalProperties: false,
        },
        schema_sha256: '0'.repeat(64),
      });
    }, /schema_sha256 mismatch/);

    const registered = registry.register({
      name: 'valid_flat_tool',
      description: 'Valid flat tool.',
      version: '1.0.0',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'search term' },
        },
        additionalProperties: false,
      },
    });
    assert.equal(registry.verifySchemaHash('valid_flat_tool', registered.schema_sha256), true);
    assert.equal(registry.verifySchemaHash('valid_flat_tool', 'f'.repeat(64)), false);
  });

  it('streams SSE chunks and propagates W3C traceparent on POST /v1/agent/stream', async () => {
    const res = await fetch(`${baseUrl}/v1/agent/stream`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        traceparent: VALID_TRACEPARENT,
      },
      body: JSON.stringify({
        prompt: 'Summarize deployment health',
        session_id: 'sess-123',
        tenant_id: 'acme',
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('traceparent'), VALID_TRACEPARENT);
    assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream/);

    const raw = await res.text();
    assert.match(raw, /event: meta\n/);
    assert.match(raw, /event: token\n/);
    assert.match(raw, /event: done\n/);
    assert.ok(raw.includes(VALID_TRACEPARENT));
  });

  it('rejects invalid traceparent and missing prompt with 400', async () => {
    const badTraceRes = await fetch(`${baseUrl}/v1/agent/stream`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        traceparent: 'not-a-valid-traceparent',
      },
      body: JSON.stringify({ prompt: 'hello' }),
    });
    assert.equal(badTraceRes.status, 400);

    const missingPromptRes = await fetch(`${baseUrl}/v1/agent/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingPromptRes.status, 400);
    assert.match(missingPromptRes.headers.get('traceparent') ?? '', /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });
});
