import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmProvider } from '@/app/providers/ConfirmProvider';
import { formatBytes, formatUptime } from '@/core/utils/format';
import { ErrorBoundary } from './ErrorBoundary';

describe('Frontend Core Components & Formatters', () => {
  it('renderiza filhos normalmente dentro de ErrorBoundary e ConfirmProvider', () => {
    const html = renderToStaticMarkup(
      createElement(
        ConfirmProvider,
        null,
        createElement(ErrorBoundary, null, createElement('div', null, 'VM Control OK')),
      ),
    );
    expect(html).toContain('VM Control OK');
  });

  it('ErrorBoundary deriva estado de erro corretamente via getDerivedStateFromError', () => {
    const state = ErrorBoundary.getDerivedStateFromError(new Error('Falha simulada'));
    expect(state.hasError).toBe(true);
    expect(state.message).toBe('Falha simulada');
  });

  it('formata bytes e uptime de forma humana e consistente', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024 * 1024)).toContain('1.0');
    expect(formatUptime(3661)).toContain('1h');
  });
});
