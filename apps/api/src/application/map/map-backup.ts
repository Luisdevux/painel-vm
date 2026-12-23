import type { ClusterItem, ClusterView } from './map-cluster.js';
import type { MapGraph } from './map-graph.js';
import { formatUtc, ID } from './map-ids.js';
import { findEngine, toTitle } from './map-names.js';
import type { MapSources } from './map-sources.js';

const LATE_MS = 26 * 60 * 60_000;
const PROVIDER_LABEL: Record<string, string> = {
  r2: 'Cloudflare R2',
  s3: 'Amazon S3',
  b2: 'Backblaze B2',
  garage: 'Garage S3',
  minio: 'MinIO',
};

function needsBackup(item: ClusterItem): boolean {
  const engine = findEngine(item.workload.containers.map((c) => c.image));
  return Boolean(
    item.isOn &&
      item.links?.isDataService &&
      item.links.claims.length > 0 &&
      engine?.protocol !== 'MQTT',
  );
}

export function backupWarning(item: ClusterItem): string | null {
  if (!needsBackup(item) || item.links?.isInBackup) return null;
  return 'Verifique se os dados deste serviço estão cobertos por uma política de backup.';
}

export function drawBackup(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  const { backupMadeAt, backupPolicies, now } = sources;
  const enabled = backupPolicies?.filter((p) => p.enabled) ?? [];
  if (enabled.length === 0 && !backupMadeAt) return;

  const databases = view.items.filter(needsBackup);
  const title = (i: ClusterItem) =>
    `${graph.nodes.get(i.id)?.name ?? i.workload.name} (${toTitle(i.project)})`;
  const failed = enabled.find((p) => p.lastStatus === 'error' || p.lastError);
  const late = enabled.find(
    (p) =>
      p.schedule === 'daily' && p.lastRunAt && now.getTime() - Date.parse(p.lastRunAt) > LATE_MS,
  );

  let warning: string | null = null;
  if (failed) warning = `${failed.name}: ${failed.lastError ?? 'a última execução falhou.'}`;
  else if (late) {
    warning = `A última execução de "${late.name}" foi em ${formatUtc(new Date(late.lastRunAt!))}.`;
  } else if (backupMadeAt && now.getTime() - backupMadeAt.getTime() > LATE_MS) {
    warning = `A última cópia é de ${formatUtc(backupMadeAt)}. Já deveria haver outra.`;
  }

  graph.node({
    id: ID.backup,
    parent: ID.vps,
    column: 2,
    name: 'Backups agendados',
    summary: backupMadeAt
      ? `Última cópia: ${formatUtc(backupMadeAt)}`
      : `${enabled.length} política(s) ativa(s)`,
    route: '/backups',
    warning,
    facts: [
      ...(backupMadeAt ? [{ label: 'Última cópia', value: formatUtc(backupMadeAt) }] : []),
      { label: 'Políticas ativas', value: String(enabled.length) },
      ...(databases.length
        ? [{ label: 'Serviços com dados', value: databases.map(title).join(', ') }]
        : []),
    ],
  });
  drawRemote(graph, sources);
}

function drawRemote(graph: MapGraph, { backupProvider, backupPolicies, now }: MapSources): void {
  if (!backupProvider) return;
  const enabled = backupPolicies?.filter((p) => p.enabled) ?? [];
  const failed = enabled.find((p) => p.lastStatus === 'error' || p.lastError);
  const late = enabled.find(
    (p) =>
      p.schedule === 'daily' && p.lastRunAt && now.getTime() - Date.parse(p.lastRunAt) > LATE_MS,
  );

  let warning: string | null = null;
  if (failed) warning = `${failed.name}: ${failed.lastError ?? 'o último envio falhou.'}`;
  else if (late) {
    warning = `O último envio de "${late.name}" foi em ${formatUtc(new Date(late.lastRunAt!))}.`;
  }

  graph.node({
    id: ID.remote,
    column: 3,
    name: PROVIDER_LABEL[backupProvider] ?? 'Armazenamento remoto',
    summary: 'Cópias fora do servidor',
    state: 'external',
    route: '/backups',
    external: true,
    warning,
    facts: enabled.map((p) => ({
      label: p.name,
      value: `${p.lastRunAt ? `Enviado em ${formatUtc(new Date(p.lastRunAt))}` : 'Nunca enviado'}, ${p.encrypt ? 'criptografado' : 'sem criptografia'}`,
    })),
  });
  graph.edge({
    from: ID.backup,
    to: ID.remote,
    label: 'envia pelo painel',
    lenses: ['data'],
    what: 'O painel empacota e envia as cópias para o armazenamento S3 configurado.',
    how: 'HTTPS',
    ifStops: 'As cópias ficam apenas no servidor local',
    evidence: 'Configurada em Backups',
  });
}
