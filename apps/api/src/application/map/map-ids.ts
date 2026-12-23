export const ID = {
  visitors: 'visitors',
  owner: 'owner',
  cloudflare: 'cf',
  hosts: 'cf.hosts',
  login: 'cf.login',
  tunnel: 'cf.tunnel',
  firewall: 'firewall',
  vps: 'vps',
  ssh: 'ssh',
  runners: 'runners',
  backup: 'backup',
  cluster: 'k3s',
  panel: 'panel',
  panelApp: 'panel.app',
  github: 'github',
  gitlab: 'gitlab',
  remote: 'remote-backup',
} as const;

const GB = 1024 ** 3;

export const projectId = (project: string) => `project:${project}`;
export const shortHost = (host: string) => host.split('.')[0]!;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const gigabytes = (bytes: number) =>
  `${(bytes / GB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;

export function formatBytes(bytes: number): string {
  return bytes >= GB / 10
    ? gigabytes(bytes)
    : `${(bytes / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

export const formatUtc = (date: Date) =>
  `${date.toLocaleString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} UTC`;
