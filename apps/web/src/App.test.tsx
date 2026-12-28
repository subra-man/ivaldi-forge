import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App.tsx';

describe('App SSR smoke', () => {
  it('renders console shell, trajectory, citations, traceparent, and native dialog without redundant ARIA', () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain('Ivaldi Forge');
    expect(html).toContain('Agent &amp; RAG Diagnostic Console');
    expect(html).toContain('traceparent:');
    expect(html).toContain('Grounded RAG Citations');
    expect(html).toContain('<dialog');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('aria-modal=');
  });
});
