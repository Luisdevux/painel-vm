import {
  Activity,
  ArchiveRestore,
  Box,
  Clock,
  Cog,
  Container,
  Cpu,
  Database,
  FileCode2,
  FolderOpen,
  Gamepad2,
  GitBranch,
  HardDrive,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  Network,
  Package,
  Rocket,
  Server,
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
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Observabilidade',
    items: [
      {
        label: 'Visão Geral',
        path: '/',
        icon: LayoutDashboard,
        keywords: ['dashboard', 'home', 'status', 'overview'],
      },
      {
        label: 'Monitoramento',
        path: '/monitoring',
        icon: Activity,
        keywords: ['metricas', 'graficos', 'historico', 'cpu', 'ram', 'keepalive', 'disco', 'cloudflare'],
      },
    ],
  },
  {
    title: 'Host Linux (Ubuntu)',
    items: [
      {
        label: 'Terminal Host',
        path: '/host/terminal',
        icon: Terminal,
        keywords: ['ssh', 'bash', 'shell', 'pty'],
      },
      {
        label: 'Processos',
        path: '/host/processes',
        icon: Cpu,
        keywords: ['htop', 'ps', 'kill', 'pid'],
      },
      {
        label: 'Systemd & Logs',
        path: '/host/services',
        icon: Server,
        keywords: ['systemctl', 'journalctl', 'daemon', 'servicos'],
      },
      {
        label: 'Cron & Agendamentos',
        path: '/host/cron',
        icon: Clock,
        keywords: ['crontab', 'timer', 'backup'],
      },
      {
        label: 'Pacotes & Energia',
        path: '/host/packages',
        icon: Package,
        keywords: ['apt', 'update', 'upgrade', 'reboot'],
      },
      {
        label: 'Rede & Firewall',
        path: '/host/network',
        icon: Network,
        keywords: ['ufw', 'portas', 'ss', 'ssh', 'cloudflare', 'fail2ban', 'intrusao'],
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
    title: 'Kubernetes (K3s)',
    items: [
      {
        label: 'Cluster & Events',
        path: '/k8s/cluster',
        icon: Layers,
        keywords: ['namespaces', 'nodes', 'eventos'],
      },
      {
        label: 'Workloads & Pods',
        path: '/k8s/workloads',
        icon: Box,
        keywords: ['deployments', 'statefulsets', 'logs', 'exec', 'scale'],
      },
      {
        label: 'Configs & Secrets',
        path: '/k8s/configs',
        icon: KeyRound,
        keywords: ['configmaps', 'secrets', 'env', 'ingress'],
      },
      {
        label: 'Disco & Imagens',
        path: '/k8s/storage',
        icon: HardDrive,
        keywords: ['pvc', 'crictl', 'containerd', 'prune'],
      },
      {
        label: 'Editor YAML',
        path: '/k8s/yaml',
        icon: FileCode2,
        keywords: ['apply', 'manifest', 'deploy'],
      },
    ],
  },
  {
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
        keywords: ['docker', 'images', 'pull', 'volumes', 'networks', 'prune'],
      },
    ],
  },
  {
    title: 'Aplicações',
    items: [
      {
        label: 'Arquivos',
        path: '/files',
        icon: FolderOpen,
        keywords: ['explorer', 'editor', 'upload', 'download'],
      },
      {
        label: 'Hub Minecraft',
        path: '/minecraft',
        icon: Gamepad2,
        keywords: ['minecraft', 'rcon', 'mods', 'backups'],
      },
      {
        label: 'Projetos & CI/CD',
        path: '/projects',
        icon: Rocket,
        keywords: ['namespaces', 'gitlab', 'runner', 'projetos'],
      },
      {
        label: 'Bancos de Dados',
        path: '/databases',
        icon: Database,
        keywords: ['mongodb', 'postgres', 'redis', 'dump', 'restore', 'banco'],
      },
      {
        label: 'Backups S3/R2',
        path: '/backups',
        icon: ArchiveRestore,
        keywords: ['backup', 's3', 'r2', 'b2', 'restore', 'snapshot', 'disaster'],
      },
    ],
  },
  {
    title: 'Administração',
    items: [
      {
        label: 'Auditoria',
        path: '/audit',
        icon: History,
        keywords: ['logs', 'acoes', 'seguranca'],
      },
      {
        label: 'Configurações',
        path: '/settings',
        icon: Cog,
        keywords: ['pin', 'snippets', 'atlas', 'seguranca'],
      },
    ],
  },
];
