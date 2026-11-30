import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queryClient } from '@/core/query/query-client';
import { AppRouter } from './AppRouter';
import { ConfirmProvider } from './providers/ConfirmProvider';
import { SudoProvider } from './providers/SudoProvider';
import { ThemeProvider } from './providers/ThemeProvider';

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <SudoProvider>
            <ConfirmProvider>
              <ErrorBoundary>
                <AppRouter />
              </ErrorBoundary>
              <Toaster position="bottom-right" richColors closeButton />
            </ConfirmProvider>
          </SudoProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
