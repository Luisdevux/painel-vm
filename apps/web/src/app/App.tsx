import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queryClient } from '@/core/query/query-client';
import { StartWorkloadProvider } from '@/features/kubernetes/start/StartWorkloadProvider';
import { AppRouter } from './AppRouter';
import { ConfirmProvider } from './providers/ConfirmProvider';
import { ThemeProvider, useTheme } from './providers/ThemeProvider';

function ThemedToaster() {
  const { theme } = useTheme();
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />;
}

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <ConfirmProvider>
            <ErrorBoundary>
              <StartWorkloadProvider>
                <AppRouter />
              </StartWorkloadProvider>
            </ErrorBoundary>
            <ThemedToaster />
          </ConfirmProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
