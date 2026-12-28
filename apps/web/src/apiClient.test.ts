import { describe, expect, it } from 'vitest';
import {
  TRACEPARENT_PATTERN,
  buildDemoRun,
  createTraceparent,
  normalizeBaseUrl,
  parseSseChunk,
  runAgentDiagnostic,
} from './apiClient.ts';

describe('apiClient', () => {
  it('generates valid W3C traceparent headers', () => {
    const sampled = createTraceparent(true);
    const unsampled = createTraceparent(false);
    expect(sampled).toMatch(TRACEPARENT_PATTERN);
    expect(sampled.endsWith('-01')).toBe(true);
    expect(unsampled).toMatch(TRACEPARENT_PATTERN);
    expect(unsampled.endsWith('-00')).toBe(true);
  });

  it('parses chunked SSE frames and preserves remainder', () => {
    const first = parseSseChunk(
      'event: step\ndata: {"id":"s1","stage":"plan"}\n\nevent: delta\ndata: partial',
    );
    expect(first.frames).toEqual([
      { event: 'step', data: '{"id":"s1","stage":"plan"}' },
    ]);
    expect(first.remainder).toBe('event: delta\ndata: partial');

    const second = parseSseChunk(`${first.remainder}\n\n`);
    expect(second.frames).toEqual([{ event: 'delta', data: 'partial' }]);
    expect(second.remainder).toBe('');
  });

  it('normalizes trailing slashes from API base URLs', () => {
    expect(normalizeBaseUrl(' https://api.example.com/// ')).toBe('https://api.example.com');
    expect(normalizeBaseUrl('')).toBe('');
  });

  it('returns deterministic offline demo result when no endpoint is configured', async () => {
    const steps: string[] = [];
    const result = await runAgentDiagnostic(
      'Check ACL isolation on hybrid RRF',
      { baseUrl: '', tenantId: 'tenant-alpha', principals: ['role:auditor'] },
      (step) => steps.push(step.stage),
    );

    expect(result.mode).toBe('demo');
    expect(result.traceparent).toMatch(TRACEPARENT_PATTERN);
    expect(result.steps.length).toBeGreaterThanOrEqual(4);
    expect(steps).toEqual(['plan', 'retrieve', 'synthesize', 'verify']);
    expect(result.citations.every((c) => c.tenantId === 'tenant-alpha')).toBe(true);
  });

  it('buildDemoRun keeps grounded citations non-empty', () => {
    const demo = buildDemoRun('Explain Helm EKS probes', {
      baseUrl: '',
      tenantId: 'tenant-beta',
      principals: ['role:sre'],
    });
    expect(demo.citations.length).toBeGreaterThan(0);
    expect(demo.durationMs).toBeGreaterThan(0);
  });
});
