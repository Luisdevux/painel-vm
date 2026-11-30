import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isChunkError: boolean;
}

function isChunkLoadFailure(error: Error): boolean {
  const msg = `${error?.name ?? ''} ${error?.message ?? ''}`;
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
    msg,
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, message: '', isChunkError: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const isChunkError = isChunkLoadFailure(error);
    return {
      hasError: true,
      isChunkError,
      message: isChunkError
        ? 'Uma nova versão do painel foi implantada. Recarregue a página para carregar os módulos atualizados.'
        : error?.message || 'Erro inesperado ao renderizar este módulo.',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[VMControl ErrorBoundary]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: '', isChunkError: false });
  };

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md space-y-4 rounded-xl border border-destructive/30 bg-card p-6 shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold">
                {this.state.isChunkError ? 'Atualização do painel disponível' : 'Falha ao carregar a tela'}
              </h2>
              <p className="break-words text-xs text-muted-foreground">{this.state.message}</p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              {!this.state.isChunkError && (
                <Button size="sm" variant="outline" onClick={this.handleRetry}>
                  Tentar novamente
                </Button>
              )}
              <Button size="sm" onClick={() => window.location.reload()}>
                <RefreshCw className="h-3.5 w-3.5" /> Recarregar página
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
