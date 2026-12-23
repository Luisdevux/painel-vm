import { drawWorkload, type ClusterView } from './map-cluster.js';
import type { MapGraph } from './map-graph.js';
import { ID, plural, shortHost } from './map-ids.js';
import { toTitle } from './map-names.js';
import type { MapSources } from './map-sources.js';

export const sshRouteOf = ({ routes }: MapSources) =>
  routes?.find((r) => r.service.startsWith('ssh://')) ?? null;

export function drawEntrance(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  const sshHost = sshRouteOf(sources)?.hostname ?? null;
  drawPeople(graph, sshHost);
  drawCloudflare(graph, sources, view, sshHost);
  drawSsh(graph, sources, sshHost);
  drawTunnel(graph, sources, view, sshHost);
  drawGateway(graph, sources, view);
}

function drawPeople(graph: MapGraph, sshHost: string | null): void {
  graph.node({
    id: ID.visitors,
    name: 'Visitantes',
    summary: 'Qualquer pessoa',
    state: 'external',
    external: true,
    facts: [{ label: 'O que vê', value: 'Os sites públicos publicados no domínio' }],
  });
  graph.node({
    id: ID.owner,
    name: 'Você',
    summary: 'Painel e SSH',
    state: 'external',
    external: true,
    facts: [
      { label: 'Painel', value: 'Login e PIN' },
      { label: 'SSH', value: sshHost ? `Chave e login, pelo túnel (${sshHost})` : 'Chave, porta 22' },
    ],
  });
}

function drawCloudflare(
  graph: MapGraph,
  { routes, accessApps, panel }: MapSources,
  view: ClusterView,
  sshHost: string | null,
): void {
  const owners = new Map<string, { label: string; isOn: boolean }>();
  if (sshHost) owners.set(sshHost, { label: 'SSH', isOn: true });
  for (const item of view.items) {
    for (const host of item.hosts) owners.set(host, { label: toTitle(item.project), isOn: item.isOn });
  }
  for (const host of view.panelHosts) owners.set(host, { label: 'Painel', isOn: true });

  const hosts = [...new Set([...(routes?.map((r) => r.hostname) ?? []), ...owners.keys()])];
  const active = hosts.filter((h) => owners.get(h)?.isOn ?? true);
  const stopped = hosts.filter((h) => !active.includes(h));
  const byProject = new Map<string, string[]>();
  for (const host of active) {
    const label = owners.get(host)?.label ?? 'Outros';
    byProject.set(label, [...(byProject.get(label) ?? []), host]);
  }

  graph.node({
    id: ID.cloudflare,
    column: 1,
    name: 'Cloudflare',
    summary: 'DNS, login e túnel',
    route: '/domains',
    external: true,
  });
  graph.node({
    id: ID.hosts,
    parent: ID.cloudflare,
    name: 'Endereços',
    summary: [
      plural(active.length, 'ativo', 'ativos'),
      stopped.length && plural(stopped.length, 'desligado', 'desligados'),
    ]
      .filter(Boolean)
      .join(', '),
    route: '/domains',
    facts: [
      ...[...byProject].map(([label, list]) => ({ label, value: list.join(', ') })),
      ...(stopped.length ? [{ label: 'Desligados', value: stopped.join(', ') }] : []),
    ],
  });

  const protectedHosts = new Set(accessApps?.map((a) => a.domain.split('/')[0]!) ?? []);
  const isListed =
    view.panelHosts.some((h) => protectedHosts.has(h)) || accessApps?.some((a) => a.isCurrentPanel);
  const loginCount = (accessApps?.length ?? 0) + (panel.requiresLogin && !isListed ? 1 : 0);
  graph.node({
    id: ID.login,
    parent: ID.cloudflare,
    name: 'Login (Access)',
    summary: accessApps || loginCount ? `Protege ${plural(loginCount, 'endereço', 'endereços')}` : 'Sem leitura',
    route: '/domains',
    warning:
      accessApps && !isListed && !panel.requiresLogin
        ? 'O painel não aparece entre os endereços com login.'
        : null,
    facts: [
      ...(panel.requiresLogin && !isListed ? [{ label: 'Painel', value: 'Só entra com login' }] : []),
      ...(accessApps ?? []).map((a) => ({ label: a.name, value: a.domain })),
    ],
  });
  graph.node({
    id: ID.tunnel,
    parent: ID.cloudflare,
    name: 'Túnel',
    summary: 'Sem porta aberta',
    route: '/domains',
    facts: [{ label: 'Como liga', value: 'A VPS chama a Cloudflare, nunca o contrário' }],
  });

  graph.edge({
    from: ID.visitors,
    to: ID.hosts,
    label: 'abre os sites',
    lenses: ['access', 'security'],
    what: 'Leva quem digita o endereço até a Cloudflare, que responde no lugar da VPS e esconde o IP dela.',
    how: 'HTTPS',
    ifStops: 'Nenhum site abre',
    evidence: 'Definida na Cloudflare',
  });
  graph.edge({
    from: ID.owner,
    to: ID.login,
    label: sshHost ? 'abre o painel e o SSH' : 'abre o painel',
    lenses: ['access', 'security'],
    what: sshHost
      ? 'Antes do painel e do SSH, a Cloudflare confirma quem é você.'
      : 'Antes do painel, a Cloudflare confirma quem é você.',
    how: 'HTTPS com login',
    ifStops: sshHost
      ? 'Você fica sem o painel e sem o SSH. Resta o console do provedor'
      : 'Você fica sem o painel. O SSH continua',
    evidence: 'Definida na Cloudflare',
  });
  graph.edge({
    from: ID.hosts,
    to: ID.tunnel,
    label: 'manda',
    lenses: ['access'],
    what: 'Entrega ao túnel cada acesso que chega nos seus endereços.',
    how: 'Regra da Cloudflare',
    ifStops: 'Nenhum site abre',
    evidence: 'Definida na Cloudflare',
  });
  graph.edge({
    from: ID.login,
    to: ID.tunnel,
    label: 'se for você',
    lenses: ['access', 'security'],
    what: sshHost
      ? 'Só deixa passar ao painel e ao SSH quem fez login.'
      : 'Só deixa passar ao painel quem fez login.',
    how: 'Cloudflare Access',
    ifStops: 'O painel não abre',
    evidence: 'Definida na Cloudflare',
  });
}

function drawSsh(
  graph: MapGraph,
  { isHostFirewallOn, openPorts, units }: MapSources,
  sshHost: string | null,
): void {
  graph.node({
    id: ID.firewall,
    column: 1,
    name: 'Firewall da Nuvem',
    summary: sshHost ? 'Nada entra direto' : 'Barra o que vem de fora',
    route: '/host/network',
    external: true,
    warning:
      isHostFirewallOn === false
        ? 'O firewall interno (UFW) está desligado. Se uma regra externa mudar, não há segunda barreira.'
        : null,
    facts: [
      { label: 'Onde mudar as regras', value: 'No provedor da VPS (VCN/Security Group)' },
      ...(sshHost ? [{ label: 'SSH', value: 'Só pelo túnel. A porta 22 pode ficar fechada' }] : []),
      ...(isHostFirewallOn === null
        ? []
        : [{ label: 'Firewall dentro da VPS', value: isHostFirewallOn ? 'Ligado' : 'Desligado' }]),
      ...(openPorts ? [{ label: 'Portas que a VPS escuta', value: openPorts.join(', ') }] : []),
    ],
  });
  const isFail2banOn = units?.find((u) => u.name === 'fail2ban.service')?.activeState === 'active';
  graph.node({
    id: ID.ssh,
    parent: ID.vps,
    name: isFail2banOn ? 'SSH e fail2ban' : 'SSH',
    summary: sshHost ? 'Chega pelo túnel' : 'Porta 22',
    route: '/host/network',
    warning:
      units && !isFail2banOn
        ? 'O fail2ban está parado: ninguém bloqueia tentativas repetidas de senha.'
        : null,
    facts: units ? [{ label: 'Bloqueio por tentativas', value: isFail2banOn ? 'Ligado' : 'Parado' }] : [],
  });
  if (sshHost) return;
  graph.edge({
    from: ID.owner,
    to: ID.firewall,
    label: 'SSH',
    lenses: ['security'],
    what: 'Sua entrada direta na VPS, sem passar pela Cloudflare. Útil se o túnel cair.',
    how: 'SSH, porta 22',
    ifStops: 'Resta só o painel',
    evidence: 'Padrão do servidor',
  });
  graph.edge({
    from: ID.firewall,
    to: ID.ssh,
    label: 'porta 22',
    lenses: ['security'],
    what: 'O provedor deixa passar a porta 22. O fail2ban bloqueia tentativas repetidas.',
    how: 'Porta 22',
    ifStops: 'Você perde o acesso direto à VPS',
    evidence: 'Padrão do servidor',
  });
}

function drawTunnel(
  graph: MapGraph,
  sources: MapSources,
  { tunnel }: ClusterView,
  sshHost: string | null,
): void {
  if (!tunnel) return;
  if (sshHost) {
    graph.edge({
      from: tunnel.id,
      to: ID.ssh,
      label: 'SSH',
      lenses: ['access', 'security'],
      what: 'Leva até a VPS o SSH de quem passou pelo login. Pela internet, a porta 22 não responde.',
      how: 'SSH pela rede interna, porta 22',
      ifStops: 'Você perde o SSH. Resta o console do provedor',
      evidence: 'Definida na Cloudflare',
    });
  }
  drawWorkload(graph, sources, tunnel, {
    parent: ID.vps,
    column: 0,
    name: 'cloudflared',
    summary: 'Ponta do túnel',
    route: '/domains',
    warning: tunnel.links?.hasInlineToken
      ? 'O token do túnel está escrito direto no Deployment. O certo é ficar num Secret.'
      : null,
  });
  graph.edge({
    from: ID.tunnel,
    to: tunnel.id,
    label: 'túnel cifrado',
    lenses: ['access', 'security'],
    what: 'Caminho cifrado entre a Cloudflare e a VPS. Nenhuma porta web precisa ficar aberta.',
    how: 'Conexão de saída, cifrada',
    ifStops: 'Todos os sites e o painel saem do ar',
    evidence: 'Definida na Cloudflare',
  });
}

function drawGateway(
  graph: MapGraph,
  sources: MapSources,
  { gateway, tunnel }: ClusterView,
): void {
  if (!gateway) return;
  drawWorkload(graph, sources, gateway, {
    parent: ID.vps,
    column: 0,
    summary: 'Entrega por endereço',
    route: '/k8s/configs',
  });
  if (!tunnel) return;
  graph.edge({
    from: tunnel.id,
    to: gateway.id,
    label: 'porta 80',
    lenses: ['access'],
    what: 'Passa todo o tráfego da web a quem decide o destino dentro da VPS.',
    how: 'HTTP interno, porta 80',
    ifStops: 'Todos os sites e o painel saem do ar',
    evidence: 'Definida na Cloudflare',
  });
}

export function linkGateway(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  if (!view.gateway) return;
  const from = view.gateway.id;
  for (const item of view.items) {
    if (item.hosts.length === 0) continue;
    const port = item.links?.services[0]?.ports[0];
    graph.edge({
      from,
      to: item.id,
      label: item.hosts.map(shortHost).join(', '),
      lenses: ['access'],
      what: `Entrega a este serviço quem acessa ${item.hosts.join(', ')}.`,
      how: `HTTP interno${port ? `, porta ${port}` : ''}`,
      ifStops: 'Este endereço não abre',
      evidence: 'Definida no Ingress',
    });
  }
  if (view.panelHosts.length === 0) return;
  graph.edge({
    from,
    to: ID.panelApp,
    label: 'painel',
    lenses: ['access'],
    what: 'Entrega este painel, que roda como serviço no host.',
    how: `HTTP interno, porta ${sources.panel.port}`,
    ifStops: 'O painel não abre',
    evidence: 'Definida no Ingress',
  });
}
