/** Consultas estritamente somente leitura expostas para agentes com sessão autenticada. Nunca inclua segredos ou mutações. */
export const STATUS_SOURCES = [
  { id: 'system', path: '/api/system/status', description: 'Status do painel, host, uptime e serviços principais' },
  { id: 'metrics', path: '/api/metrics/latest', description: 'Telemetria atual de CPU, memória, disco, carga e rede' },
  { id: 'projects', path: '/api/apps/projects', description: 'Namespaces de aplicação, workloads, pods e ingresses K3s' },
  { id: 'databases', path: '/api/databases/instances', description: 'Instâncias de banco de dados descobertas no K3s/Docker' },
  { id: 'alerts', path: '/api/monitoring/alerts', description: 'Alertas ativos, regras e janelas de manutenção' },
  { id: 'cloudflare', path: '/api/monitoring/cloudflare', description: 'Status do daemon cloudflared e conexões QUIC' },
  { id: 'map', path: '/api/map', description: 'Mapa da VPS com nós, ligações e avisos consolidados' },
  { id: 'oci', path: '/api/oci/summary', description: 'Resumo de custos e projeção mensal da Oracle Cloud' },
] as const;
