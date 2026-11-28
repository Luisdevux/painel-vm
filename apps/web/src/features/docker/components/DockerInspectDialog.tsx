import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import type { DockerContainer } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { dockerApi } from '../api/docker.api';

interface Props {
  container: DockerContainer | null;
  onClose: () => void;
}

export function DockerInspectDialog({ container, onClose }: Props) {
  const inspectQuery = useQuery({
    queryKey: container ? queryKeys.docker.inspect(container.id) : ['docker', 'inspect', 'none'],
    queryFn: () => dockerApi.inspectContainer(container!.id),
    enabled: Boolean(container),
  });

  const data = inspectQuery.data;

  return (
    <Dialog open={Boolean(container)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">Inspect — {container?.name}</DialogTitle>
          <DialogDescription className="font-mono text-xs">
            ID: {container?.shortId} · Variáveis sensíveis mascaradas automaticamente (OWASP A02)
          </DialogDescription>
        </DialogHeader>

        {inspectQuery.isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : !data ? (
          <p className="text-xs text-muted-foreground">Não foi possível inspecionar este container.</p>
        ) : (
          <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1 font-mono text-xs">
            <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">Status:</span>{' '}
                <Badge variant={data.state.running ? 'success' : 'secondary'}>{data.state.status}</Badge>
              </div>
              <div>
                <span className="text-muted-foreground">Restart Policy:</span> {data.restartPolicy || 'no'} (
                {data.restartCount}x)
              </div>
              <div className="sm:col-span-2">
                <span className="text-muted-foreground">Imagem:</span> {data.image}
              </div>
              {data.cmd.length > 0 && (
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground">Cmd:</span> {data.cmd.join(' ')}
                </div>
              )}
            </div>

            {data.networks.length > 0 && (
              <div className="space-y-1">
                <p className="font-sans text-xs font-semibold">Redes</p>
                <div className="space-y-1 rounded-md border p-2.5">
                  {data.networks.map((n) => (
                    <div key={n.name} className="flex flex-wrap justify-between gap-2">
                      <strong>{n.name}</strong>
                      <span className="text-muted-foreground">
                        IP: {n.ipAddress ?? '—'} · GW: {n.gateway ?? '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.mounts.length > 0 && (
              <div className="space-y-1">
                <p className="font-sans text-xs font-semibold">Mounts / Volumes</p>
                <div className="space-y-1 rounded-md border p-2.5">
                  {data.mounts.map((m, idx) => (
                    <div key={idx} className="flex flex-wrap items-center gap-2 break-all">
                      <Badge variant="outline" className="text-[10px]">
                        {m.type} · {m.rw ? 'rw' : 'ro'}
                      </Badge>
                      <span>{m.source}</span>
                      <span className="text-muted-foreground">→</span>
                      <span className="text-primary">{m.destination}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <p className="font-sans text-xs font-semibold">Variáveis de Ambiente ({data.env.length})</p>
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2.5">
                {data.env.length === 0 ? (
                  <p className="text-muted-foreground">Nenhuma variável definida.</p>
                ) : (
                  data.env.map((e, idx) => (
                    <div key={`${e.key}-${idx}`} className="flex items-center gap-2 break-all">
                      <span className="font-semibold">{e.key}=</span>
                      <span className={e.masked ? 'text-amber-500' : 'text-muted-foreground'}>{e.value}</span>
                      {e.masked && <Lock className="h-3 w-3 shrink-0 text-amber-500" />}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
