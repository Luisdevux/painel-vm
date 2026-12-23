import {
  Activity,
  ArchiveRestore,
  BookOpen,
  Box,
  Clock,
  Cloud,
  Cog,
  Coins,
  Container,
  Cpu,
  Database,
  FileCode2,
  FolderOpen,
  Gamepad2,
  GitBranch,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  Map as MapIcon,
  Network,
  Package,
  Rocket,
  ScrollText,
  Server,
  SlidersHorizontal,
  Store,
  Terminal,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  description: string;
  path: string;
  icon: LucideIcon;
  keywords?: string[];
}

export interface NavSection {
  id: string;
  title: string;
  items: NavItem[];
}

/** Chave da aba opcional de Proxy Reverso em Domínios & Cloudflare. */
export const PROXY_TAB_ID = '/domains?tab=proxy';

/** Nenhuma tela escondida por padrão no VM Control — usuário escolhe o que ocultar. */
export const DEFAULT_HIDDEN: string[] = [];

/** Itens fixos no topo da barra lateral. */
export const FIXED_TOP_NAV: NavItem[] = [
  {
    label: 'Visão Geral',
    description: 'Saúde do servidor, widgets modulares e atalhos rápidos',
    path: '/',
    icon: LayoutDashboard,
    keywords: ['dashboard', 'home', 'status', 'overview', 'saude'],
  },
  {
    label: 'Mapa da VPS',
    description: 'Visualização interativa dos serviços, túneis, bancos e conexões',
    path: '/map',
    icon: MapIcon,
    keywords: ['mapa', 'arquitetura', 'grafo', 'rede', 'conexoes', 'diagrama'],
  },
];

/** Itens fixos no rodapé da barra lateral. */
export const FIXED_BOTTOM_NAV: NavItem[] = [
  {
    label: 'Documentação',
    description: 'Guias internos de operação, deploy, segurança e diagnóstico',
    path: '/docs',
    icon: BookOpen,
    keywords: ['docs', 'guia', 'ajuda', 'manual', 'llms'],
  },
  {
    label: 'Configurações',
    description: 'PIN pessoal, usuários, banco MongoDB, menu lateral e backups de config',
    path: '/settings',
    icon: Cog,
    keywords: ['pin', 'snippets', 'atlas', 'seguranca', 'emails', 'whitelist', 'menu'],
  },
];

/** Itens fixos que podem ser ocultados pelo usuário na aba Menu Lateral. */
export const HIDEABLE_FIXED: NavItem[] = [FIXED_TOP_NAV[1]!, FIXED_BOTTOM_NAV[0]!];

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'observability',
    title: 'Observabilidade',
    items: [
      {
        label: 'Monitoramento',
        description: 'Métricas ao vivo, alertas, SLA, manutenção e certificados TLS',
        path: '/monitoring',
        icon: Activity,
        keywords: [
          'metricas',
          'graficos',
          'historico',
          'cpu',
          'ram',
          'keepalive',
          'disco',
          'alertas',
          'discord',
          'telegram',
          'webhook',
          'sla',
          'health',
          'status',
          'tls',
        ],
      },
      {
        label: 'Central de Logs',
        description: 'Busca unificada em journald, pods K3s e containers Docker',
        path: '/logs',
        icon: ScrollText,
        keywords: ['logs', 'journal', 'pods', 'docker', 'regex', 'erro', 'tail', 'unificado'],
      },
      {
        label: 'Domínios & Cloudflare',
        description: 'Túnel Cloudflare, DNS, Zero Trust, Firewall e Proxy Reverso',
        path: '/domains',
        icon: Globe,
        keywords: ['cloudflare', 'dns', 'tunnel', 'dominios', 'https', 'cname', 'rotas', 'publicar', 'proxy'],
      },
      {
        label: 'Oracle Cloud & Custos',
        description: 'Monitoramento de custos OCI, projeções e limites de orçamento',
        path: '/oracle',
        icon: Coins,
        keywords: ['oracle', 'oci', 'custos', 'billing', 'fatura', 'always free', 'payg', 'orcamento', 'budgets'],
      },
    ],
  },
  {
    id: 'host',
    title: 'Host Linux (Ubuntu)',
    items: [
      {
        label: 'Terminal Host',
        description: 'Terminal interativo PTY protegido por PIN',
        path: '/host/terminal',
        icon: Terminal,
        keywords: ['ssh', 'bash', 'shell', 'pty', 'root'],
      },
      {
        label: 'Processos',
        description: 'Processos em execução, uso de CPU/RAM e sinais SIGTERM/SIGKILL',
        path: '/host/processes',
        icon: Cpu,
        keywords: ['htop', 'ps', 'kill', 'pid', 'sigterm', 'sigkill'],
      },
      {
        label: 'Systemd & Logs',
        description: 'Serviços do sistema operacional e streaming de journalctl',
        path: '/host/services',
        icon: Server,
        keywords: ['systemctl', 'journalctl', 'daemon', 'servicos', 'unit'],
      },
      {
        label: 'Cron & Agendamentos',
        description: 'Tarefas agendadas em crontab e timers systemd',
        path: '/host/cron',
        icon: Clock,
        keywords: ['crontab', 'timer', 'agendamento'],
      },
      {
        label: 'Pacotes APT',
        description: 'Atualizações de sistema, pacotes instalados e instalação segura',
        path: '/host/packages',
        icon: Package,
        keywords: ['apt', 'update', 'upgrade', 'autoremove', 'instalar'],
      },
      {
        label: 'Sistema & Manutenção',
        description: 'Swap, hostname, timezone, dmesg, kernel e energia',
        path: '/host/system',
        icon: SlidersHorizontal,
        keywords: ['sistema', 'reboot', 'energia', 'swap', 'hostname', 'timezone', 'dmesg', 'kernel', 'hosts', 'keepalive'],
      },
      {
        label: 'Rede & Firewall',
        description: 'Regras UFW, portas abertas, fail2ban e ferramentas de rede',
        path: '/host/network',
        icon: Network,
        keywords: ['ufw', 'portas', 'ss', 'ssh', 'fail2ban', 'intrusao', 'ping', 'dig'],
      },
      {
        label: 'Git & Auto-Deploy',
        description: 'Repositórios locais, webhooks HMAC, rollback e auto-update do painel',
        path: '/host/git',
        icon: GitBranch,
        keywords: ['git', 'pull', 'clone', 'deploy', 'update', 'rollback', 'painel', 'webhook'],
      },
    ],
  },
  {
    id: 'kubernetes',
    title: 'Kubernetes (K3s)',
    items: [
      {
        label: 'Cluster & Events',
        description: 'Saúde dos nós, namespaces, eventos, insights e backup do datastore',
        path: '/k8s/cluster',
        icon: Layers,
        keywords: ['namespaces', 'nodes', 'eventos', 'helm', 'tls', 'certificados', 'sqlite', 'kubeconfig'],
      },
      {
        label: 'Workloads & Pods',
        description: 'Deployments, StatefulSets, CronJobs, escala, start com dependências e logs',
        path: '/k8s/workloads',
        icon: Box,
        keywords: ['deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'logs', 'exec', 'scale', 'rollback'],
      },
      {
        label: 'Configs, Secrets & Rede',
        description: 'ConfigMaps, Secrets protegidos por PIN, Services e Ingresses',
        path: '/k8s/configs',
        icon: KeyRound,
        keywords: ['configmaps', 'secrets', 'env', 'ingress', 'services', 'traefik', 'pullsecret'],
      },
      {
        label: 'Disco & Imagens',
        description: 'Volumes PVC, imagens containerd, radar de updates e limpeza',
        path: '/k8s/storage',
        icon: HardDrive,
        keywords: ['pvc', 'crictl', 'containerd', 'prune', 'volumes', 'radar'],
      },
      {
        label: 'Editor YAML',
        description: 'Edição, diff ao vivo, dry-run e apply de manifestos Kubernetes',
        path: '/k8s/yaml',
        icon: FileCode2,
        keywords: ['apply', 'manifest', 'deploy', 'diff'],
      },
    ],
  },
  {
    id: 'docker',
    title: 'Docker Engine',
    items: [
      {
        label: 'Containers',
        description: 'Gerenciamento de containers Docker, logs, stats e exec',
        path: '/docker/containers',
        icon: Container,
        keywords: ['docker', 'containers', 'exec', 'logs', 'stats'],
      },
      {
        label: 'Stacks (Compose)',
        description: 'Projetos Docker Compose, editor YAML e redeploy',
        path: '/docker/stacks',
        icon: Layers,
        keywords: ['docker', 'compose', 'stacks', 'yaml'],
      },
      {
        label: 'Imagens & Volumes',
        description: 'Imagens locais, pull, volumes, redes e limpeza segura',
        path: '/docker/resources',
        icon: HardDrive,
        keywords: ['docker', 'images', 'pull', 'volumes', 'networks', 'prune', 'registry'],
      },
    ],
  },
  {
    id: 'data-backups',
    title: 'Dados & Backups',
    items: [
      {
        label: 'Arquivos',
        description: 'Explorador e editor de arquivos do host com upload e zip',
        path: '/files',
        icon: FolderOpen,
        keywords: ['explorer', 'editor', 'upload', 'download', 'chmod', 'zip', 'tail'],
      },
      {
        label: 'Bancos de Dados',
        description: 'Inspeção, diagrama ER, consultas read-only, dump e restore',
        path: '/databases',
        icon: Database,
        keywords: ['mongodb', 'postgres', 'postgresql', 'redis', 'dump', 'restore', 'banco', 'er', 'diagrama'],
      },
      {
        label: 'Buckets S3',
        description: 'Administração nativa de Garage, MinIO, R2, AWS S3 e Backblaze B2',
        path: '/buckets',
        icon: Cloud,
        keywords: ['bucket', 's3', 'garage', 'minio', 'r2', 'storage', 'objetos', 'arquivos', 'b2'],
      },
      {
        label: 'Backups S3/R2',
        description: 'Políticas agendadas, criptografia AES-256-GCM e restauração',
        path: '/backups',
        icon: ArchiveRestore,
        keywords: ['backup', 's3', 'r2', 'b2', 'minio', 'restore', 'snapshot', 'disaster', 'aes'],
      },
    ],
  },
  {
    id: 'apps',
    title: 'Aplicações',
    items: [
      {
        label: 'App Store & Deploy',
        description: 'Deploy guiado de templates prontos em K3s ou Docker Compose',
        path: '/deploy',
        icon: Store,
        keywords: ['appstore', 'subir', 'deploy', 'instalar', 'wizard', 'n8n', 'postgres', 'grafana', 'wordpress'],
      },
      {
        label: 'Hub Minecraft',
        description: 'Console RCON, mods Modrinth, ícone, MOTD, backups e diagnósticos',
        path: '/minecraft',
        icon: Gamepad2,
        keywords: ['minecraft', 'rcon', 'mods', 'jar', 'backups'],
      },
      {
        label: 'Projetos & CI/CD',
        description: 'Visão consolidada por namespace, domínios, pods e start inteligente',
        path: '/projects',
        icon: Rocket,
        keywords: ['namespaces', 'gitlab', 'runner', 'projetos'],
      },
    ],
  },
  {
    id: 'admin',
    title: 'Administração',
    items: [
      {
        label: 'Auditoria',
        description: 'Trilha completa de ações elevadas e alterações no servidor',
        path: '/audit',
        icon: History,
        keywords: ['logs', 'acoes', 'seguranca', 'historico', 'pin'],
      },
    ],
  },
];

/** Lista plana de todas as rotas navegáveis (usada por busca Ctrl+K, Mapa e Docs). */
export const NAV_ITEMS: NavItem[] = [
  ...FIXED_TOP_NAV,
  ...NAV_SECTIONS.flatMap((s) => s.items),
  ...FIXED_BOTTOM_NAV,
];

/** Indica se o item de navegação corresponde à rota atual. */
export function isNavItemActive(item: Pick<NavItem, 'path'>, pathname: string): boolean {
  return item.path === '/'
    ? pathname === '/'
    : pathname === item.path || pathname.startsWith(`${item.path}/`);
}

/** Aplica a lista de itens ocultos à navegação da barra lateral. */
export function filterNavSections(sections: NavSection[], hidden: ReadonlyArray<string>): NavSection[] {
  const hiddenSet = new Set(hidden);
  return sections
    .filter((section) => !hiddenSet.has(section.id))
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !hiddenSet.has(item.path)),
    }))
    .filter((section) => section.items.length > 0);
}
