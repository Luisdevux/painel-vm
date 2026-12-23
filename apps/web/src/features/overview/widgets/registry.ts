import type { ComponentType } from 'react';
import type { WidgetId } from '../lib/widget-catalog';
import * as classic from './classic-widgets';
import * as core from './core-widgets';
import * as data from './data-widgets';
import * as infra from './infra-widgets';

/** Conteúdo de cada widget do catálogo; TypeScript garante cobertura total. */
export const WIDGET_CONTENT: Record<WidgetId, ComponentType> = {
  'saude-rapida': classic.QuickHealthStripWidget,
  saude: core.HealthWidget,
  servicos: core.ServicesWidget,
  atalhos: core.ShortcutsWidget,
  cpu: core.CpuWidget,
  memoria: core.MemoryWidget,
  disco: core.DiskWidget,
  carga: core.LoadWidget,
  nucleos: core.CoresWidget,
  grafico: core.CpuChartWidget,

  alertas: infra.AlertsWidget,
  logs: infra.ErrorLogsWidget,
  oracle: infra.OracleWidget,
  projecao: infra.OracleProjectionWidget,
  auditoria: infra.AuditWidget,
  pacotes: classic.PackagesWidget,
  tunel: infra.TunnelWidget,
  rotas: infra.RoutesWidget,
  projetos: infra.ProjectsWidget,
  radar: infra.ImageRadarWidget,
  mine: infra.MinecraftWidget,
  docker: infra.DockerWidget,
  git: infra.GitReposWidget,

  bancos: data.DatabasesWidget,
  garage: data.GarageWidget,
  buckets: data.BucketsWidget,
  backups: classic.BackupsWidget,
};
