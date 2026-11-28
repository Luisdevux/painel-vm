import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queryClient } from '@/core/query/query-client';
import { AppRouter } from './AppRouter';
import { SudoProvider } from './providers/SudoProvider';
import { ThemeProvider } from './providers/ThemeProvider';

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <SudoProvider>
            <AppRouter />
            <Toaster position="bottom-right" richColors closeButton />
          </SudoProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
