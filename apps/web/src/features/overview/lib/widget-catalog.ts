import type { OverviewWidgetSize } from '@vmcontrol/shared';

export interface WidgetInfo {
  id: string;
  label: string;
  title: string;
  path: string;
  sizes: ReadonlyArray<OverviewWidgetSize>;
  metric?: boolean;
  tip?: string;
}

export interface WidgetTab {
  name: string;
  widgets: ReadonlyArray<WidgetInfo>;
}

export interface WidgetSection {
  name: string;
  tabs: ReadonlyArray<WidgetTab>;
}

export const WIDGET_SECTIONS: ReadonlyArray<WidgetSection> = [
  {
    name: 'Geral',
    tabs: [
      {
        name: 'Resumo',
        widgets: [
          { id: 'saude-rapida', label: 'Saúde rápida', title: 'Saúde rápida', path: '/monitoring', sizes: [4] },
          { id: 'saude', label: 'Saúde do servidor', title: 'Saúde do servidor', path: '/monitoring', sizes: [2, 4] },
          { id: 'servicos', label: 'Serviços principais', title: 'Serviços principais', path: '/host/services', sizes: [2, 4] },
          { id: 'atalhos', label: 'Atalhos rápidos', title: 'Atalhos rápidos', path: '/deploy', sizes: [2, 4] },
        ],
      },
      {
        name: 'Recursos',
        widgets: [
          { id: 'cpu', label: 'CPU', title: 'CPU', path: '/monitoring', sizes: [1, 2], metric: true, tip: 'Uso agregado de todos os núcleos agora.' },
          { id: 'memoria', label: 'Memória', title: 'Memória', path: '/monitoring', sizes: [1, 2], metric: true },
          { id: 'disco', label: 'Disco', title: 'Disco', path: '/monitoring', sizes: [1, 2], metric: true },
          { id: 'carga', label: 'Carga', title: 'Carga (load)', path: '/monitoring', sizes: [1, 2], metric: true, tip: 'Load average (1m, 5m e 15m).' },
          { id: 'nucleos', label: 'Por núcleo', title: 'Uso por núcleo', path: '/monitoring', sizes: [4, 2] },
          { id: 'grafico', label: 'Gráfico CPU', title: 'CPU (última hora)', path: '/monitoring', sizes: [4, 2] },
        ],
      },
    ],
  },
  {
    name: 'Observabilidade',
    tabs: [
      {
        name: 'Monitoramento & Custos',
        widgets: [
          { id: 'alertas', label: 'Alertas', title: 'Alertas ativos', path: '/monitoring', sizes: [2, 4] },
          { id: 'logs', label: 'Logs de erro', title: 'Logs recentes', path: '/logs', sizes: [2, 4] },
          { id: 'oracle', label: 'Custos OCI', title: 'Oracle Cloud (custos)', path: '/oracle', sizes: [2, 4] },
          { id: 'projecao', label: 'Projeção OCI', title: 'Projeção do mês (OCI)', path: '/oracle', sizes: [1, 2], metric: true },
          { id: 'auditoria', label: 'Auditoria', title: 'Auditoria recente', path: '/audit', sizes: [2, 4] },
          { id: 'pacotes', label: 'Pacotes APT', title: 'Pacotes APT', path: '/host/packages', sizes: [1, 2], metric: true },
        ],
      },
      {
        name: 'Cloudflare',
        widgets: [
          { id: 'tunel', label: 'Túnel Cloudflare', title: 'Túnel Cloudflare', path: '/domains', sizes: [1, 2], metric: true },
          { id: 'rotas', label: 'Rotas públicas', title: 'Rotas do túnel', path: '/domains', sizes: [2, 4] },
        ],
      },
    ],
  },
  {
    name: 'Apps & Infra',
    tabs: [
      {
        name: 'Projetos & Minecraft',
        widgets: [
          { id: 'projetos', label: 'Projetos K3s', title: 'Projetos no cluster', path: '/projects', sizes: [2, 4] },
          { id: 'radar', label: 'Radar de imagens', title: 'Radar de imagens', path: '/k8s/storage', sizes: [2, 4] },
          { id: 'mine', label: 'Minecraft', title: 'Servidor Minecraft', path: '/minecraft', sizes: [2, 4] },
          { id: 'docker', label: 'Docker', title: 'Containers Docker', path: '/docker/containers', sizes: [2, 4] },
          { id: 'git', label: 'Git & Deploy', title: 'Repositórios Git', path: '/host/git', sizes: [2, 4] },
        ],
      },
    ],
  },
  {
    name: 'Dados',
    tabs: [
      {
        name: 'Bancos & Storage',
        widgets: [
          { id: 'bancos', label: 'Bancos de dados', title: 'Bancos descobertos', path: '/databases', sizes: [2, 4] },
          { id: 'garage', label: 'Garage S3', title: 'Servidores Garage', path: '/buckets', sizes: [2, 4] },
          { id: 'buckets', label: 'Conexões S3', title: 'Buckets conectados', path: '/buckets', sizes: [1, 2], metric: true },
          { id: 'backups', label: 'Backups S3/R2', title: 'Backups S3/R2', path: '/backups', sizes: [2, 4] },
        ],
      },
    ],
  },
];

export type WidgetId =
  | 'saude-rapida'
  | 'saude'
  | 'servicos'
  | 'atalhos'
  | 'cpu'
  | 'memoria'
  | 'disco'
  | 'carga'
  | 'nucleos'
  | 'grafico'
  | 'alertas'
  | 'logs'
  | 'oracle'
  | 'projecao'
  | 'auditoria'
  | 'pacotes'
  | 'tunel'
  | 'rotas'
  | 'projetos'
  | 'radar'
  | 'mine'
  | 'docker'
  | 'git'
  | 'bancos'
  | 'garage'
  | 'buckets'
  | 'backups';

const ALL_WIDGETS: WidgetInfo[] = WIDGET_SECTIONS.flatMap((s) => s.tabs.flatMap((t) => t.widgets));

export function getTabWidgets(tab: WidgetTab): ReadonlyArray<WidgetInfo> {
  return tab.widgets;
}

export function findWidget(id: string): WidgetInfo | undefined {
  return ALL_WIDGETS.find((w) => w.id === id);
}
