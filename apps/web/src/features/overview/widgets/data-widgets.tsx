import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { bucketsApi } from '@/features/buckets/api/buckets.api';
import { garageApi } from '@/features/buckets/api/garage.api';
import { databasesApi } from '@/features/databases/api/databases.api';
import { Empty, Loaded, Metric, Rows } from '../components/WidgetParts';
import { plural } from '../lib/widget-format';

export function DatabasesWidget() {
  const query = useQuery({
    queryKey: queryKeys.databases.instances,
    queryFn: databasesApi.listInstances,
    staleTime: 30_000,
  });
  return (
    <Loaded query={query}>
      {(items) =>
        items.length === 0 ? (
          <Empty>Nenhum banco descoberto no K3s ou Docker.</Empty>
        ) : (
          <Rows
            more="/databases"
            rows={items.map((db) => ({
              key: db.id,
              name: db.name,
              detail: `${db.engine} · ${db.source}${db.namespace ? ` (${db.namespace})` : ''}`,
              value: db.ready ? 'Rodando' : db.status,
              tone: db.ready ? 'ok' : 'warn',
              to: '/databases',
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function GarageWidget() {
  const query = useQuery({
    queryKey: queryKeys.garage.servers,
    queryFn: garageApi.listServers,
    staleTime: 30_000,
  });
  return (
    <Loaded query={query}>
      {(servers) =>
        servers.length === 0 ? (
          <Empty>Nenhum servidor Garage conectado.</Empty>
        ) : (
          <Rows
            more="/buckets"
            rows={servers.map((s) => ({
              key: s.id,
              name: s.name,
              detail: s.local ? 'Local no cluster' : s.adminUrl,
              value: s.region,
              tone: 'ok',
              to: '/buckets',
            }))}
          />
        )
      }
    </Loaded>
  );
}

export function BucketsWidget() {
  const query = useQuery({
    queryKey: queryKeys.buckets.connections,
    queryFn: bucketsApi.listConnections,
    staleTime: 30_000,
  });
  return (
    <Loaded query={query}>
      {(list) => (
        <Metric
          value={String(list.length)}
          percent={list.length > 0 ? 100 : 0}
          tone={list.length > 0 ? 'ok' : 'off'}
          line1={plural(list.length, 'bucket conectado', 'buckets conectados')}
          line2="Garage, MinIO, R2, AWS S3 e B2"
        />
      )}
    </Loaded>
  );
}
