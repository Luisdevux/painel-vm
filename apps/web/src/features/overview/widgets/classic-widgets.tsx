import { useQuery } from '@tanstack/react-query';
import { Bell, Boxes, HardDrive, Package } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { backupsApi } from '@/features/backups/api/backups.api';
import { hostApi } from '@/features/host/api/host.api';
import { k8sApi } from '@/features/kubernetes/api/k8s.api';
import { useAlertsOverview } from '@/features/monitoring/hooks/use-monitoring';
import { Empty, Loaded, Metric, Rows, type Tone } from '../components/WidgetParts';
import { plural } from '../lib/widget-format';

function usePackagesQuery() {
  return useQuery({
    queryKey: queryKeys.host.packages,
    queryFn: hostApi.getPackages,
    staleTime: 60_000,
    refetchInterval: 120_000,
  });
}

function useBackupsQuery() {
  return useQuery({
    queryKey: queryKeys.backups.overview,
    queryFn: backupsApi.getOverview,
    staleTime: 60_000,
    refetchInterval: 120_000,
  });
}

function useK8sOverviewQuery() {
  return useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function QuickHealthStripWidget() {
  const alerts = useAlertsOverview();
  const k8s = useK8sOverviewQuery();
  const packages = usePackagesQuery();
  const backups = useBackupsQuery();

  const firingCount = alerts.data?.activeFiringCount ?? 0;
  const rulesCount = alerts.data?.rules.length ?? 0;

  const runningPods = k8s.data?.summary.runningPods ?? 0;
  const totalPods = k8s.data?.summary.totalPods ?? 0;
  const failedPods = k8s.data?.summary.failedPods ?? 0;

  const upgradableCount = packages.data?.upgradableCount ?? 0;
  const securityCount = packages.data?.securityCount ?? 0;
  const rebootRequired = Boolean(packages.data?.rebootRequired);

  const activePolicies = backups.data?.policies.filter((p) => p.enabled).length ?? 0;
  const lastRun = backups.data?.runs[0] ?? null;

  return (
    <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2 xl:grid-cols-4">
      <Link
        to="/monitoring?tab=alerts"
        className="group rounded-lg border bg-background/50 p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Bell className="h-3.5 w-3.5" />
            Alertas Ativos
          </span>
          {alerts.data && (
            <Badge variant={firingCount > 0 ? 'destructive' : 'success'}>
              {firingCount > 0 ? 'Disparado' : 'OK'}
            </Badge>
          )}
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
          {alerts.data ? firingCount : alerts.isError ? '—' : '…'}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {alerts.data
            ? `${plural(rulesCount, 'regra configurada', 'regras configuradas')}`
            : alerts.isError
              ? 'Indisponível'
              : 'Carregando…'}
        </p>
      </Link>

      <Link
        to="/k8s/pods"
        className="group rounded-lg border bg-background/50 p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Boxes className="h-3.5 w-3.5" />
            Pods K3s
          </span>
          {k8s.data && (
            <Badge
              variant={
                !k8s.data.connected ? 'secondary' : failedPods > 0 ? 'destructive' : 'success'
              }
            >
              {!k8s.data.connected ? 'Offline' : failedPods > 0 ? `${failedPods} falha` : 'OK'}
            </Badge>
          )}
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
          {k8s.data ? (k8s.data.connected ? `${runningPods}/${totalPods}` : '—') : k8s.isError ? '—' : '…'}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {k8s.data
            ? k8s.data.connected
              ? `${plural(k8s.data.summary.pendingPods, 'pendente', 'pendentes')} · ${k8s.data.nodes.length} nó(s)`
              : 'Cluster não conectado'
            : k8s.isError
              ? 'Indisponível'
              : 'Carregando…'}
        </p>
      </Link>

      <Link
        to="/host/packages"
        className="group rounded-lg border bg-background/50 p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Package className="h-3.5 w-3.5" />
            Pacotes APT
          </span>
          {packages.data && (
            <Badge
              variant={
                rebootRequired || securityCount > 0
                  ? 'warning'
                  : upgradableCount > 0
                    ? 'secondary'
                    : 'success'
              }
            >
              {rebootRequired ? 'Reboot' : securityCount > 0 ? `${securityCount} seg.` : upgradableCount > 0 ? 'Pendente' : 'OK'}
            </Badge>
          )}
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
          {packages.data ? upgradableCount : packages.isError ? '—' : '…'}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {packages.data
            ? upgradableCount === 0
              ? 'Sistema atualizado'
              : `${plural(securityCount, 'atualização de segurança', 'atualizações de segurança')}`
            : packages.isError
              ? 'Indisponível'
              : 'Carregando…'}
        </p>
      </Link>

      <Link
        to="/backups"
        className="group rounded-lg border bg-background/50 p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5" />
            Backups S3/R2
          </span>
          {backups.data && (
            <Badge
              variant={
                !backups.data.s3.configured
                  ? 'secondary'
                  : lastRun?.status === 'error'
                    ? 'destructive'
                    : lastRun?.status === 'success'
                      ? 'success'
                      : 'secondary'
              }
            >
              {!backups.data.s3.configured
                ? 'Off'
                : lastRun?.status === 'error'
                  ? 'Erro'
                  : lastRun?.status === 'success'
                    ? 'OK'
                    : 'Pronto'}
            </Badge>
          )}
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
          {backups.data ? activePolicies : backups.isError ? '—' : '…'}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {backups.data
            ? !backups.data.s3.configured
              ? 'S3/R2 não configurado'
              : lastRun
                ? `Último: ${formatDateTime(lastRun.startedAt)}`
                : `${plural(activePolicies, 'política ativa', 'políticas ativas')}`
            : backups.isError
              ? 'Indisponível'
              : 'Carregando…'}
        </p>
      </Link>
    </div>
  );
}

export function PackagesWidget() {
  const query = usePackagesQuery();
  return (
    <Loaded query={query}>
      {(p) => {
        const tone: Tone | undefined = p.rebootRequired
          ? 'bad'
          : p.securityCount > 0
            ? 'warn'
            : p.upgradableCount === 0
              ? 'ok'
              : undefined;
        const pct = Math.min(100, p.upgradableCount * 5);
        return (
          <Metric
            value={String(p.upgradableCount)}
            percent={p.upgradableCount === 0 ? 0 : Math.max(8, pct)}
            tone={tone}
            line1={
              p.upgradableCount === 0
                ? 'Todos os pacotes em dia'
                : `${plural(p.securityCount, 'pacote de segurança', 'pacotes de segurança')}`
            }
            line2={p.rebootRequired ? 'Reinicialização pendente' : 'Nenhum reboot exigido'}
          />
        );
      }}
    </Loaded>
  );
}

export function BackupsWidget() {
  const query = useBackupsQuery();
  return (
    <Loaded query={query}>
      {(b) => {
        if (!b.s3.configured) {
          return <Empty>Configure um bucket S3/R2 em Backups para acompanhar políticas.</Empty>;
        }
        if (b.policies.length === 0) {
          return <Empty>Nenhuma política de backup cadastrada ainda.</Empty>;
        }
        return (
          <Rows
            more="/backups"
            rows={b.policies.map((p) => {
              const tone: Tone = !p.enabled
                ? 'off'
                : p.lastStatus === 'error'
                  ? 'bad'
                  : p.lastStatus === 'running'
                    ? 'warn'
                    : p.lastStatus === 'success'
                      ? 'ok'
                      : 'off';
              return {
                key: p.id,
                name: p.name,
                detail: `${p.sourceType} · ${p.schedule}`,
                value: p.lastRunAt ? formatDateTime(p.lastRunAt) : 'Nunca executou',
                tone,
                to: '/backups',
              };
            })}
          />
        );
      }}
    </Loaded>
  );
}
