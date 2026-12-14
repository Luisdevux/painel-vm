import {
  Activity,
  ArchiveRestore,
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
  path: string;
  icon: LucideIcon;
  keywords?: string[];
}

export interface NavSection {
  id: string;
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'observability',
    title: 'Observabilidade',
    items: [
      {
        label: 'Visão Geral',
        path: '/',
        icon: LayoutDashboard,
        keywords: ['dashboard', 'home', 'status', 'overview', 'saude'],
      },
      {
        label: 'Monitoramento',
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
        ],
      },
      {
        label: 'Central de Logs',
        path: '/logs',
        icon: ScrollText,
        keywords: ['logs', 'journal', 'pods', 'docker', 'regex', 'erro', 'tail', 'unificado'],
      },
      {
        label: 'Domínios & Cloudflare',
        path: '/domains',
        icon: Globe,
        keywords: ['cloudflare', 'dns', 'tunnel', 'dominios', 'https', 'cname', 'rotas', 'publicar'],
      },
      {
        label: 'Oracle Cloud & Custos',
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
        path: '/host/terminal',
        icon: Terminal,
        keywords: ['ssh', 'bash', 'shell', 'pty', 'root'],
      },
      {
        label: 'Processos',
        path: '/host/processes',
        icon: Cpu,
        keywords: ['htop', 'ps', 'kill', 'pid', 'sigterm', 'sigkill'],
      },
      {
        label: 'Systemd & Logs',
        path: '/host/services',
        icon: Server,
        keywords: ['systemctl', 'journalctl', 'daemon', 'servicos', 'unit'],
      },
      {
        label: 'Cron & Agendamentos',
        path: '/host/cron',
        icon: Clock,
        keywords: ['crontab', 'timer', 'agendamento'],
      },
      {
        label: 'Pacotes APT',
        path: '/host/packages',
        icon: Package,
        keywords: ['apt', 'update', 'upgrade', 'autoremove', 'instalar', 'docker'],
      },
      {
        label: 'Sistema & Manutenção',
        path: '/host/system',
        icon: SlidersHorizontal,
        keywords: ['sistema', 'reboot', 'energia', 'swap', 'hostname', 'timezone', 'dmesg', 'kernel', 'hosts', 'keepalive'],
      },
      {
        label: 'Rede & Firewall',
        path: '/host/network',
        icon: Network,
        keywords: ['ufw', 'portas', 'ss', 'ssh', 'fail2ban', 'intrusao', 'ping', 'dig'],
      },
      {
        label: 'Git & Auto-Deploy',
        path: '/host/git',
        icon: GitBranch,
        keywords: ['git', 'pull', 'clone', 'deploy', 'update', 'rollback', 'painel'],
      },
    ],
  },
  {
    id: 'kubernetes',
    title: 'Kubernetes (K3s)',
    items: [
      {
        label: 'Cluster & Events',
        path: '/k8s/cluster',
        icon: Layers,
        keywords: ['namespaces', 'nodes', 'eventos', 'helm', 'tls', 'certificados', 'sqlite', 'kubeconfig'],
      },
      {
        label: 'Workloads & Pods',
        path: '/k8s/workloads',
        icon: Box,
        keywords: ['deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'logs', 'exec', 'scale', 'rollback'],
      },
      {
        label: 'Configs, Secrets & Rede',
        path: '/k8s/configs',
        icon: KeyRound,
        keywords: ['configmaps', 'secrets', 'env', 'ingress', 'services', 'traefik', 'pullsecret'],
      },
      {
        label: 'Disco & Imagens',
        path: '/k8s/storage',
        icon: HardDrive,
        keywords: ['pvc', 'crictl', 'containerd', 'prune', 'volumes'],
      },
      {
        label: 'Editor YAML',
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
        path: '/docker/containers',
        icon: Container,
        keywords: ['docker', 'containers', 'exec', 'logs', 'stats'],
      },
      {
        label: 'Stacks (Compose)',
        path: '/docker/stacks',
        icon: Layers,
        keywords: ['docker', 'compose', 'stacks', 'yaml'],
      },
      {
        label: 'Imagens & Volumes',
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
        path: '/files',
        icon: FolderOpen,
        keywords: ['explorer', 'editor', 'upload', 'download', 'chmod', 'zip', 'tail'],
      },
      {
        label: 'Bancos de Dados',
        path: '/databases',
        icon: Database,
        keywords: ['mongodb', 'postgres', 'postgresql', 'redis', 'dump', 'restore', 'banco'],
      },
      {
        label: 'Buckets S3',
        path: '/buckets',
        icon: Cloud,
        keywords: ['bucket', 's3', 'garage', 'minio', 'r2', 'storage', 'objetos', 'arquivos', 'b2'],
      },
      {
        label: 'Backups S3/R2',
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
        path: '/deploy',
        icon: Store,
        keywords: [
          'appstore',
          'subir',
          'deploy',
          'instalar',
          'wizard',
          'n8n',
          'postgres',
          'grafana',
          'wordpress',
          'docker',
          'k3s',
          'https',
        ],
      },
      {
        label: 'Hub Minecraft',
        path: '/minecraft',
        icon: Gamepad2,
        keywords: ['minecraft', 'rcon', 'mods', 'jar', 'backups'],
      },
      {
        label: 'Projetos & CI/CD',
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
        path: '/audit',
        icon: History,
        keywords: ['logs', 'acoes', 'seguranca', 'historico', 'pin'],
      },
      {
        label: 'Configurações',
        path: '/settings',
        icon: Cog,
        keywords: ['pin', 'snippets', 'atlas', 'seguranca', 'emails', 'whitelist'],
      },
    ],
  },
];
