import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { appsApi } from '@/features/apps/api/apps.api';
import { countActivePods, countReadyPods, getProjectState } from '@/features/apps/lib/project-status';
import { auditApi } from '@/features/audit/api/audit.api';
import { dockerApi } from '@/features/docker/api/docker.api';
import { hostApi } from '@/features/host/api/host.api';
import { monitoringApi } from '@/features/monitoring/api/monitoring.api';
import { formatOciCurrency, ociApi } from '@/features/oci/api/oci.api';
import { Empty, Fields, Loaded, Metric, Rows } from '../components/WidgetParts';
import { auditActionLabel, plural, shortDate } from '../lib/widget-format';

export function AlertsWidget() {
  const query = useQuery({
    queryKey: queryKeys.monitoring.alerts,
    queryFn: monitoringApi.getAlerts,
    refetchInterval: 30_000,
  });
  return (
    <Loaded query={query}>
      {(data) =>
        data.activeFiringCount === 0 ? (
          <Empty>Nenhum alerta disparando agora.</Empty>
        ) : (
          <Rows
            more="/monitoring"
            rows={data.events
              .filter((e) => e.state === 'firing')
              .slice(0, 6)
              .map((ev) => ({
                key: ev.id,
                name: ev.ruleName,
                detail: ev.message,
                value: shortDate(ev.ts),
                tone: 'bad',
                to: '/monitoring',
              }))}
          />
        )
      }
    </Loaded>
  );
}

export function ErrorLogsWidget() {
  const query = useQuery({
    queryKey: ['overview', 'error-logs'],
    queryFn: () =>
      monitoringApi.queryLogs({
        sourceIds: [],
        levels: ['error'],
        limit: 15,
        sinceMinutes: 60,
        useRegex: false,
      }),
    refetchInterval: 60_000,
  });
  return (
    <Loaded query={query}>
      {(data) =>
        data.entries.length === 0 ? (
          <Empty>Nenhum erro registrado na última hora.</Empty>
        ) : (
          <Rows
            more="/logs"
            rows={data.entries.slice(0, 5).map((entry, idx) => ({
              key: `${entry.sourceId}-${idx}`,
              name: entry.sourceLabel,
              detail: entry.message,
              value: entry.ts ? shortDate(entry.ts) : '—',
              tone: entry.level === 'error' ? 'bad' : 'warn',
              to: '/logs',
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function OracleWidget() {
  const query = useQuery({
    queryKey: ['oci', 'summary'],
    queryFn: ociApi.getSummary,
    staleTime: 60_000,
  });
  return (
    <Loaded query={query}>
      {(s) =>
        !s.configured ? (
          <Empty>Oracle Cloud não configurada. Conecte em Oracle Cloud & Custos.</Empty>
        ) : (
          <Fields
            fields={[
              { name: 'Tenancy', value: s.tenancyName ?? '—' },
              {
                name: 'Gasto do mês',
                value: formatOciCurrency(s.currentMonthCost, s.currency),
                tone: s.isAlwaysFreeZero ? 'ok' : undefined,
              },
              {
                name: 'Projeção',
                value: formatOciCurrency(s.projectedMonthCost, s.currency),
              },
              { name: 'Top serviço', value: s.topService ?? '—' },
            ]}
          />
        )
      }
    </Loaded>
  );
}

export function OracleProjectionWidget() {
  const query = useQuery({
    queryKey: ['oci', 'summary'],
    queryFn: ociApi.getSummary,
    staleTime: 60_000,
  });
  return (
    <Loaded query={query}>
      {(s) =>
        !s.configured ? (
          <Empty>OCI não configurada.</Empty>
        ) : (
          <Metric
            value={formatOciCurrency(s.projectedMonthCost, s.currency)}
            percent={s.isAlwaysFreeZero ? 0 : 100}
            tone={s.isAlwaysFreeZero ? 'ok' : 'warn'}
            line1={`Atual: ${formatOciCurrency(s.currentMonthCost, s.currency)}`}
            line2={s.isAlwaysFreeZero ? 'Dentro do Always Free' : `Região: ${s.region ?? '—'}`}
          />
        )
      }
    </Loaded>
  );
}

export function AuditWidget() {
  const query = useQuery({
    queryKey: ['overview', 'audit'],
    queryFn: () => auditApi.list({ page: 1, pageSize: 6 }),
    staleTime: 30_000,
  });
  return (
    <Loaded query={query}>
      {(data) =>
        data.items.length === 0 ? (
          <Empty>Nenhum evento de auditoria ainda.</Empty>
        ) : (
          <Rows
            more="/audit"
            rows={data.items.map((ev) => ({
              key: ev.id,
              name: auditActionLabel(ev.action),
              detail: ev.target ?? ev.actorEmail,
              value: shortDate(ev.ts),
              tone: ev.status === 'success' ? 'ok' : 'bad',
              to: '/audit',
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function TunnelWidget() {
  const query = useQuery({
    queryKey: queryKeys.monitoring.cloudflare,
    queryFn: monitoringApi.getCloudflare,
    refetchInterval: 30_000,
  });
  return (
    <Loaded query={query}>
      {(cf) => (
        <Metric
          value={cf.healthy ? `${cf.activeConnections}` : 'Off'}
          percent={cf.healthy ? 100 : 0}
          tone={cf.healthy ? 'ok' : 'off'}
          line1={cf.healthy ? 'Túnel conectado' : 'Túnel indisponível'}
          line2={cf.mode ? `Modo: ${cf.mode}` : undefined}
        />
      )}
    </Loaded>
  );
}

export function RoutesWidget() {
  const query = useQuery({
    queryKey: queryKeys.monitoring.cloudflareRoutes,
    queryFn: monitoringApi.getCloudflareRoutes,
    staleTime: 60_000,
  });
  return (
    <Loaded query={query}>
      {(data) =>
        !data.configured || data.routes.length === 0 ? (
          <Empty>Nenhuma rota pública configurada na API Cloudflare.</Empty>
        ) : (
          <Rows
            more="/domains"
            rows={data.routes.map((r) => ({
              key: `${r.hostname}-${r.service}`,
              name: r.hostname,
              detail: r.service,
              value: 'HTTPS',
              tone: 'ok',
              href: `https://${r.hostname}`,
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function ProjectsWidget() {
  const query = useQuery({
    queryKey: queryKeys.apps.projects,
    queryFn: appsApi.getProjects,
    refetchInterval: 30_000,
  });
  return (
    <Loaded query={query}>
      {(data) =>
        !data.connected || data.projects.length === 0 ? (
          <Empty>Nenhum projeto K3s descoberto.</Empty>
        ) : (
          <Rows
            more="/projects"
            rows={data.projects.map((p) => {
              const st = getProjectState(p);
              return {
                key: p.namespace,
                name: p.namespace,
                detail: `${p.workloads.length} workload(s)`,
                value: `${countReadyPods(p)}/${countActivePods(p)} pods`,
                tone: st === 'healthy' ? 'ok' : st === 'attention' ? 'warn' : st === 'down' ? 'bad' : 'off',
                to: '/projects',
              };
            })}
          />
        )
      }
    </Loaded>
  );
}

export function ImageRadarWidget() {
  const query = useQuery({
    queryKey: queryKeys.monitoring.imageUpdates(false),
    queryFn: () => monitoringApi.getImageUpdates({ includeSystem: false }),
    staleTime: 120_000,
  });
  return (
    <Loaded query={query}>
      {(data) => {
        const outdated = data.items.filter((i) => i.status === 'update_available');
        if (outdated.length === 0) {
          return <Empty>Todas as imagens monitoradas estão atualizadas.</Empty>;
        }
        return (
          <Rows
            more="/k8s/storage"
            rows={outdated.map((i) => ({
              key: i.id,
              name: i.workloadName,
              detail: i.image,
              value: 'Update',
              tone: 'warn',
              to: '/k8s/storage',
            }))}
          />
        );
      }}
    </Loaded>
  );
}

export function MinecraftWidget() {
  const query = useQuery({
    queryKey: ['overview', 'minecraft'],
    queryFn: appsApi.getMinecraftStatus,
    refetchInterval: 30_000,
  });
  return (
    <Loaded query={query}>
      {(s) =>
        !s.configured ? (
          <Empty>Hub Minecraft ainda não configurado nesta VM.</Empty>
        ) : (
          <Fields
            fields={[
              {
                name: 'Status',
                value: s.readyReplicas > 0 ? 'Online' : 'Offline',
                tone: s.readyReplicas > 0 ? 'ok' : 'off',
              },
              { name: 'Mods ativos', value: `${s.modsCount} (${s.disabledModsCount} off)` },
              { name: 'Versão', value: s.detectedMcVersion ?? '—' },
            ]}
          />
        )
      }
    </Loaded>
  );
}

export function DockerWidget() {
  const query = useQuery({
    queryKey: queryKeys.docker.overview,
    queryFn: dockerApi.getOverview,
    staleTime: 30_000,
  });
  return (
    <Loaded query={query}>
      {(d) =>
        !d.available ? (
          <Empty>Docker Engine não disponível neste host.</Empty>
        ) : (
          <Fields
            fields={[
              {
                name: 'Rodando',
                value: String(d.summary.containersRunning),
                tone: d.summary.containersRunning > 0 ? 'ok' : 'off',
              },
              { name: 'Parados', value: String(d.summary.containersStopped) },
              { name: 'Imagens', value: String(d.summary.imagesCount) },
              { name: 'Volumes', value: String(d.summary.volumesCount) },
            ]}
          />
        )
      }
    </Loaded>
  );
}

export function GitReposWidget() {
  const query = useQuery({
    queryKey: queryKeys.host.gitRepos,
    queryFn: hostApi.listGitRepos,
    staleTime: 60_000,
  });
  return (
    <Loaded query={query}>
      {(repos) =>
        repos.length === 0 ? (
          <Empty>Nenhum repositório Git em aplicacoes.</Empty>
        ) : (
          <Rows
            more="/host/git"
            rows={repos.map((r) => ({
              key: r.name,
              name: r.name,
              detail: r.branch,
              value: r.dirtyCount > 0 ? 'Alterado' : plural(r.behind, 'commit atrás', 'commits atrás'),
              tone: r.dirtyCount > 0 || r.behind > 0 ? 'warn' : 'ok',
              to: '/host/git',
            }))}
          />
        )
      }
    </Loaded>
  );
}
