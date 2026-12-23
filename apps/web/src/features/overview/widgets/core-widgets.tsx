import { useQuery } from '@tanstack/react-query';
import type { MetricsHistoryResponse } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatUptimeDetailed } from '@/core/utils/format';
import {
  Bars,
  Empty,
  Fields,
  Loaded,
  Metric,
  Rows,
  Shortcuts,
  usageTone,
} from '../components/WidgetParts';
import { useLatestMetrics, useSystemStatus } from '../hooks/use-overview';
import { chartPath, decimal, percent, plural, ratio, usedOf } from '../lib/widget-format';

export function CpuWidget() {
  const query = useLatestMetrics();
  return (
    <Loaded query={query}>
      {(m) => (
        <Metric
          value={percent(m.cpu.totalPercent)}
          percent={m.cpu.totalPercent}
          tone={usageTone(m.cpu.totalPercent)}
          line1={`${plural(m.cpu.cores, 'núcleo', 'núcleos')} · user ${percent(m.cpu.userPercent)}`}
          line2={`sys ${percent(m.cpu.systemPercent)} · iowait ${percent(m.cpu.iowaitPercent)}`}
        />
      )}
    </Loaded>
  );
}

export function MemoryWidget() {
  const query = useLatestMetrics();
  return (
    <Loaded query={query}>
      {(m) => (
        <Metric
          value={percent(m.memory.usedPercent)}
          percent={m.memory.usedPercent}
          tone={usageTone(m.memory.usedPercent)}
          line1={usedOf(m.memory.usedBytes, m.memory.totalBytes)}
          line2={
            m.memory.swapTotalBytes > 0
              ? `Swap: ${usedOf(m.memory.swapUsedBytes, m.memory.swapTotalBytes)}`
              : 'Swap desativado'
          }
        />
      )}
    </Loaded>
  );
}

export function DiskWidget() {
  const query = useLatestMetrics();
  return (
    <Loaded query={query}>
      {(m) => (
        <Metric
          value={percent(m.disk.usedPercent)}
          percent={m.disk.usedPercent}
          tone={usageTone(m.disk.usedPercent)}
          line1={usedOf(m.disk.usedBytes, m.disk.totalBytes)}
          line2={`Montado em ${m.disk.mount}`}
        />
      )}
    </Loaded>
  );
}

export function LoadWidget() {
  const query = useLatestMetrics();
  return (
    <Loaded query={query}>
      {(m) => {
        const pct = ratio(m.load.load1, m.cpu.cores);
        return (
          <Metric
            value={decimal(m.load.load1, 2)}
            percent={pct}
            tone={usageTone(pct)}
            line1={`5m ${decimal(m.load.load5, 2)} · 15m ${decimal(m.load.load15, 2)}`}
            line2={`Capacidade: ${m.cpu.cores} núcleos`}
          />
        );
      }}
    </Loaded>
  );
}

export function CoresWidget() {
  const query = useLatestMetrics();
  return (
    <Loaded query={query}>
      {(m) =>
        m.cpu.perCorePercent.length === 0 ? (
          <Empty>Telemetria por núcleo indisponível.</Empty>
        ) : (
          <Bars
            items={m.cpu.perCorePercent.map((val, idx) => ({
              name: `Core ${idx}`,
              value: percent(val),
              percent: val,
              tone: usageTone(val),
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function CpuChartWidget() {
  const query = useQuery({
    queryKey: queryKeys.metrics.history('1h'),
    queryFn: () => apiClient.get<MetricsHistoryResponse>('/api/metrics/history?range=1h'),
    refetchInterval: 30_000,
  });
  return (
    <Loaded query={query}>
      {(data) => {
        const path = chartPath(data.points.map((p) => ({ ts: p.ts, value: p.cpu.totalPercent })));
        if (!path) return <Empty>Aguardando mais amostras de histórico.</Empty>;
        const last = data.points.at(-1)?.cpu.totalPercent ?? 0;
        return (
          <div className="pt-3">
            <svg
              viewBox="0 0 400 100"
              preserveAspectRatio="none"
              className="h-28 w-full overflow-visible"
              aria-label="Histórico de CPU na última hora"
            >
              <line x1="0" y1="50" x2="400" y2="50" className="stroke-border" strokeDasharray="3 3" />
              <path
                d={path}
                fill="none"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                className="stroke-emerald-500"
              />
            </svg>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              Atual: {percent(last)} · {data.points.length} amostras ({data.source})
            </p>
          </div>
        );
      }}
    </Loaded>
  );
}

export function HealthWidget() {
  const query = useSystemStatus();
  return (
    <Loaded query={query}>
      {(s) => (
        <Fields
          fields={[
            { name: 'Host', value: s.hostname },
            { name: 'Uptime', value: formatUptimeDetailed(s.uptimeSeconds) },
            { name: 'Versão', value: `v${s.version}` },
            { name: 'Node', value: s.nodeVersion },
          ]}
        />
      )}
    </Loaded>
  );
}

export function ServicesWidget() {
  const query = useSystemStatus();
  return (
    <Loaded query={query}>
      {(s) => {
        const mongo = s.services.mongodb.status;
        return (
          <Rows
            more="/host/services"
            rows={[
              {
                name: 'MongoDB do Painel',
                detail: s.services.mongodb.database ?? undefined,
                value: mongo === 'connected' ? 'Conectado' : mongo,
                tone: mongo === 'connected' ? 'ok' : mongo === 'connecting' ? 'warn' : 'bad',
                to: '/settings',
              },
              {
                name: 'Kubernetes (K3s)',
                value: s.services.k3s.kubeconfigPresent ? 'Configurado' : 'Ausente',
                tone: s.services.k3s.kubeconfigPresent ? 'ok' : 'off',
                to: '/k8s/cluster',
              },
              {
                name: 'Cloudflare Access',
                value: s.services.cloudflareAccess.enabled ? 'Ativo' : 'Local/Dev',
                tone: s.services.cloudflareAccess.enabled ? 'ok' : 'off',
                to: '/domains',
              },
              {
                name: 'Serviço do Painel',
                detail: s.panelServiceName,
                value: 'Ativo',
                tone: 'ok',
                to: '/host/services',
              },
            ]}
          />
        );
      }}
    </Loaded>
  );
}

export function ShortcutsWidget() {
  return (
    <Shortcuts
      links={[
        ['Mapa da VPS', '/map'],
        ['Subir App', '/deploy'],
        ['Projetos K3s', '/projects'],
        ['Central de Logs', '/logs'],
        ['Terminal Host', '/host/terminal'],
        ['Bancos (ER)', '/databases'],
        ['Buckets S3', '/buckets'],
        ['Oracle Cloud', '/oracle'],
      ]}
    />
  );
}
