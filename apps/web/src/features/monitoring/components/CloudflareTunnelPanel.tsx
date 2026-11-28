import { useState } from 'react';
import { Cloud, Globe, RefreshCw, TerminalSquare, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useCloudflareStatus } from '../hooks/use-monitoring';

export function CloudflareTunnelPanel() {
  const { data, isLoading, refetch, isFetching } = useCloudflareStatus();
  const [showLogs, setShowLogs] = useState(false);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-sky-400" />
            Cloudflare Tunnel (cloudflared)
          </CardTitle>
          <CardDescription>
            Status do túnel outbound QUIC, PoPs conectados e detecção de versão.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={data?.healthy ? 'success' : 'destructive'}>
            {data?.healthy ? 'Online' : 'Indisponível'}
          </Badge>
          <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {isLoading || !data ? (
          <Skeleton className="h-28 w-full" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">Modo de Execução</div>
                <div className="mt-1 font-mono text-sm font-semibold">
                  {data.mode} {data.podName ? `(${data.podName})` : ''}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">Conexões QUIC</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                  {data.activeConnections} ativas
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">Versão</div>
                <div className="mt-1 font-mono text-sm font-semibold">
                  {data.version ?? '—'}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">PoPs Cloudflare</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {data.edgeLocations.length > 0 ? (
                    data.edgeLocations.map((loc) => (
                      <Badge key={loc} variant="info" className="font-mono text-[10px]">
                        <Globe className="h-2.5 w-2.5" />
                        {loc.toUpperCase()}
                      </Badge>
                    ))
                  ) : (
                    <span className="font-mono text-xs text-muted-foreground">—</span>
                  )}
                </div>
              </div>
            </div>

            {data.latestVersionHint && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                <TriangleAlert className="h-4 w-4 shrink-0" />
                <span>
                  Atualização disponível do <code className="font-mono">cloudflared</code>:{' '}
                  <strong>{data.version}</strong> → <strong>{data.latestVersionHint}</strong>.
                </span>
              </div>
            )}

            {data.error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-400">
                {data.error}
              </p>
            )}

            {data.recentLogs.length > 0 && (
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => setShowLogs((prev) => !prev)}
                >
                  <TerminalSquare className="h-3.5 w-3.5" />
                  {showLogs ? 'Ocultar logs recentes' : `Ver últimos ${data.recentLogs.length} logs`}
                </Button>
                {showLogs && (
                  <pre className="mt-2 max-h-60 overflow-auto rounded-lg border bg-black p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                    {data.recentLogs.join('\n')}
                  </pre>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
