import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 4_000,
    },
  },
});

export const queryKeys = {
  auth: {
    session: ['auth', 'session'] as const,
  },
  system: {
    status: ['system', 'status'] as const,
  },
  metrics: {
    latest: ['metrics', 'latest'] as const,
    history: (range: string) => ['metrics', 'history', range] as const,
  },
  monitoring: {
    disk: ['monitoring', 'disk'] as const,
    cloudflare: ['monitoring', 'cloudflare'] as const,
    healthChecks: ['monitoring', 'health-checks'] as const,
  },
  audit: {
    list: (limit: number) => ['audit', 'list', limit] as const,
  },
  snippets: {
    list: ['snippets', 'list'] as const,
  },
};
