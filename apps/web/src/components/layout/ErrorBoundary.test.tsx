import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmProvider } from '@/app/providers/ConfirmProvider';
import { formatBytes, formatUptime, formatUptimeDetailed } from '@/core/utils/format';
import { isSudoValid } from '@/features/auth/hooks/use-session';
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
    expect(state.isChunkError).toBe(false);
    expect(state.message).toBe('Falha simulada');

    const chunkState = ErrorBoundary.getDerivedStateFromError(
      new Error('Failed to fetch dynamically imported module: /assets/Foo.js'),
    );
    expect(chunkState.hasError).toBe(true);
    expect(chunkState.isChunkError).toBe(true);
  });

  it('valida expiração de sessão sudo via isSudoValid', () => {
    const base = {
      authenticated: true,
      email: 'admin@example.com',
      authMode: 'cloudflare' as const,
      isOwner: true,
      pinConfigured: true,
      pinResetRequired: false,
      pinUpdatedAt: null,
      sudoTtlSeconds: 900,
    };
    expect(isSudoValid(undefined)).toBe(false);
    expect(isSudoValid({ ...base, sudoActive: false, sudoExpiresAt: null })).toBe(false);
    expect(
      isSudoValid({
        ...base,
        sudoActive: true,
        sudoExpiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    ).toBe(false);
    expect(
      isSudoValid({
        ...base,
        sudoActive: true,
        sudoExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    ).toBe(true);
  });

  it('formata bytes e uptime de forma humana e consistente', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024 * 1024)).toContain('1.0');
    expect(formatUptime(3661)).toContain('1h');
    expect(formatUptime(5 * 86400 + 3 * 3600)).toBe('5d 3h');
    expect(formatUptimeDetailed(5 * 86400 + 3 * 3600 + 120)).toContain('Online há 5 dias, 3 horas');
  });
});
