import {
  Activity,
  Box,
  Clock,
  Cog,
  Cpu,
  FileCode2,
  FolderOpen,
  Gamepad2,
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
  phase?: number;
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
        phase: 3,
        keywords: ['ssh', 'bash', 'shell', 'pty'],
      },
      {
        label: 'Processos',
        path: '/host/processes',
        icon: Cpu,
        phase: 3,
        keywords: ['htop', 'ps', 'kill', 'pid'],
      },
      {
        label: 'Systemd & Logs',
        path: '/host/services',
        icon: Server,
        phase: 3,
        keywords: ['systemctl', 'journalctl', 'daemon', 'servicos'],
      },
      {
        label: 'Cron & Agendamentos',
        path: '/host/cron',
        icon: Clock,
        phase: 3,
        keywords: ['crontab', 'timer', 'backup'],
      },
      {
        label: 'Pacotes & Energia',
        path: '/host/packages',
        icon: Package,
        phase: 3,
        keywords: ['apt', 'update', 'upgrade', 'reboot'],
      },
      {
        label: 'Rede & Firewall',
        path: '/host/network',
        icon: Network,
        phase: 3,
        keywords: ['ufw', 'portas', 'ss', 'ssh', 'cloudflare'],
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
        phase: 4,
        keywords: ['namespaces', 'nodes', 'eventos'],
      },
      {
        label: 'Workloads & Pods',
        path: '/k8s/workloads',
        icon: Box,
        phase: 4,
        keywords: ['deployments', 'statefulsets', 'logs', 'exec', 'scale'],
      },
      {
        label: 'Configs & Secrets',
        path: '/k8s/configs',
        icon: KeyRound,
        phase: 4,
        keywords: ['configmaps', 'secrets', 'env', 'ingress'],
      },
      {
        label: 'Disco & Imagens',
        path: '/k8s/storage',
        icon: HardDrive,
        phase: 4,
        keywords: ['pvc', 'crictl', 'containerd', 'prune'],
      },
      {
        label: 'Editor YAML',
        path: '/k8s/yaml',
        icon: FileCode2,
        phase: 4,
        keywords: ['apply', 'manifest', 'deploy'],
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
        phase: 5,
        keywords: ['explorer', 'editor', 'upload', 'download'],
      },
      {
        label: 'Hub Minecraft',
        path: '/minecraft',
        icon: Gamepad2,
        phase: 5,
        keywords: ['valley-server', 'rcon', 'mods', 'backups'],
      },
      {
        label: 'Projetos & CI/CD',
        path: '/projects',
        icon: Rocket,
        phase: 5,
        keywords: ['rotardv', 'gitlab', 'runner'],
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

export const ALL_NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((s) => s.items);
