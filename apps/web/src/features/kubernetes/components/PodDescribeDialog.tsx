import { useQuery } from '@tanstack/react-query';
import type { K8sPod } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { k8sApi } from '../api/k8s.api';

interface PodDescribeDialogProps {
  pod: K8sPod | null;
  onClose: () => void;
}

export function PodDescribeDialog({ pod, onClose }: PodDescribeDialogProps) {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: pod ? queryKeys.k8s.podDescribe(pod.namespace, pod.name) : ['k8s', 'pod-describe', 'none'],
    queryFn: () => k8sApi.describePod(pod!.namespace, pod!.name),
    enabled: Boolean(pod),
  });

  return (
    <Dialog open={Boolean(pod)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[82vh] max-w-3xl flex-col gap-4 overflow-hidden">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">
            Describe: {pod?.namespace}/{pod?.name}
          </DialogTitle>
          <DialogDescription>Inspeção detalhada de containers, condições, volumes e eventos.</DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto pr-1 text-xs">
          {isLoading ? (
            <Skeleton className="h-52 w-full" />
          ) : isError || !data ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              {error instanceof ApiClientError
                ? error.message
                : 'Não foi possível carregar os detalhes deste pod.'}
            </div>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border p-2.5">
                  <div className="text-muted-foreground">Node / IP</div>
                  <div className="mt-1 font-mono font-semibold">
                    {data.pod.nodeName ?? '—'} · {data.pod.podIp ?? '—'}
                  </div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-muted-foreground">ServiceAccount / QoS</div>
                  <div className="mt-1 font-mono font-semibold">
                    {data.serviceAccount ?? 'default'} · {data.qosClass ?? '—'}
                  </div>
                </div>
                <div className="rounded-lg border p-2.5">
                  <div className="text-muted-foreground">HostNetwork / Owner</div>
                  <div className="mt-1 font-mono font-semibold">
                    {data.hostNetwork ? 'sim' : 'não'} · {data.pod.ownerKind ?? '—'}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="mb-1.5 font-semibold uppercase tracking-wider text-muted-foreground">
                  Containers
                </h4>
                <div className="space-y-1.5">
                  {data.pod.containers.map((c) => (
                    <div key={c.name} className="rounded-lg border p-2.5 font-mono">
                      <div className="flex items-center justify-between">
                        <strong>{c.name}</strong>
                        <Badge variant={c.ready ? 'success' : 'destructive'}>
                          {c.state} {c.reason ? `(${c.reason})` : ''} · {c.restarts} restarts
                        </Badge>
                      </div>
                      <div className="mt-1 truncate text-muted-foreground">{c.image}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="mb-1.5 font-semibold uppercase tracking-wider text-muted-foreground">
                  Condições & Volumes
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {data.conditions.map((c) => (
                    <Badge key={c.type} variant={c.status === 'True' ? 'success' : 'warning'}>
                      {c.type}: {c.status}
                    </Badge>
                  ))}
                  {data.volumes.map((v) => (
                    <Badge key={v.name} variant="outline" className="font-mono">
                      vol:{v.name} ({v.sourceType})
                    </Badge>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="mb-1.5 font-semibold uppercase tracking-wider text-muted-foreground">
                  Eventos do Pod ({data.events.length})
                </h4>
                {data.events.length === 0 ? (
                  <p className="text-muted-foreground">Nenhum evento recente registrado.</p>
                ) : (
                  <div className="space-y-1.5">
                    {data.events.map((ev) => (
                      <div key={ev.uid} className="rounded border p-2 font-mono">
                        <div className="flex items-center justify-between">
                          <Badge variant={ev.type === 'Warning' ? 'warning' : 'secondary'}>
                            {ev.reason} (x{ev.count})
                          </Badge>
                          <span className="text-muted-foreground">
                            {ev.lastTimestamp ? formatDateTime(ev.lastTimestamp) : '—'}
                          </span>
                        </div>
                        <p className="mt-1 text-foreground">{ev.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
