import { useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { auditApi } from '../api/audit.api';

export function AuditPage() {
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: queryKeys.audit.list(100),
    queryFn: () => auditApi.list(100),
  });

  return (
    <div>
      <PageHeader
        title="Auditoria de Segurança"
        description="Histórico de ações administrativas e elevações via PIN registradas no MongoDB Atlas."
        actions={
          <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        }
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Eventos Recentes</CardTitle>
            <CardDescription>
              Origem dos dados: <span className="font-mono">{data?.source ?? '—'}</span>
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono">
            {data?.items.length ?? 0} registros
          </Badge>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : !data?.items.length ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              Nenhum evento de auditoria registrado ainda.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="py-2.5 pr-4">Data</th>
                    <th className="py-2.5 pr-4">Usuário</th>
                    <th className="py-2.5 pr-4">Ação</th>
                    <th className="py-2.5 pr-4">Alvo</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-mono text-xs">
                  {data.items.map((entry) => (
                    <tr key={entry.id} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap py-2.5 pr-4 text-muted-foreground">
                        {formatDateTime(entry.ts)}
                      </td>
                      <td className="py-2.5 pr-4">{entry.actorEmail}</td>
                      <td className="py-2.5 pr-4">
                        <span className="inline-flex items-center gap-1.5">
                          {entry.elevated && <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />}
                          {entry.action}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-muted-foreground">{entry.target ?? '—'}</td>
                      <td className="py-2.5 pr-4">
                        <Badge
                          variant={
                            entry.status === 'success'
                              ? 'success'
                              : entry.status === 'denied'
                                ? 'warning'
                                : 'destructive'
                          }
                        >
                          {entry.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right text-muted-foreground">{entry.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
