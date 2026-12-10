import { describe, expect, it } from 'vitest';
import { parseCloudflaredLogs, parseCloudflaredMetrics } from './cloudflare.service.js';

describe('CloudflareMonitorService log parser', () => {
  it('extrai versão, recomendação de update, conexões ativas e PoPs GRU dos logs reais', () => {
    const sample = [
      '2026-11-25T04:22:51Z INF Registered tunnel connection connIndex=0 connection=574944dd event=0 ip=198.41.200.233 location=gru21 protocol=quic',
      '2026-11-25T07:05:35Z INF Registered tunnel connection connIndex=2 connection=7ce6fee6 event=0 ip=198.41.192.47 location=gru20 protocol=quic',
      '2026-11-26T07:38:28Z INF Registered tunnel connection connIndex=3 connection=3f27d971 event=0 ip=198.41.200.43 location=gru18 protocol=quic',
      '2026-11-27T04:19:15Z INF Registered tunnel connection connIndex=1 connection=d0d54abd event=0 ip=198.41.192.167 location=gru13 protocol=quic',
      '2026-11-27T15:47:36Z WRN Your version 2026.7.3 is outdated. We recommend upgrading it to 2026.11.2',
    ].join('\n');

    const parsed = parseCloudflaredLogs(sample);
    expect(parsed.version).toBe('2026.7.3');
    expect(parsed.latestVersionHint).toBe('2026.11.2');
    expect(parsed.activeConnections).toBe(4);
    expect(parsed.edgeLocations).toEqual(['gru13', 'gru18', 'gru20', 'gru21']);
  });

  it('extrai versão, conexões QUIC e PoPs ativos em tempo real do endpoint Prometheus /metrics', () => {
    const metricsSample = [
      '# HELP build_info Build and version information',
      'build_info{goversion="go1.27.4",revision="2026-12-03-15:07 UTC",type="",version="2026.12.0"} 1',
      'cloudflared_tunnel_ha_connections 4',
      'cloudflared_tunnel_server_locations{connection_id="0",edge_location="gru13"} 1',
      'cloudflared_tunnel_server_locations{connection_id="1",edge_location="gru23"} 1',
      'cloudflared_tunnel_server_locations{connection_id="2",edge_location="gru19"} 1',
      'cloudflared_tunnel_server_locations{connection_id="3",edge_location="gru13"} 1',
      'cloudflared_tunnel_server_locations{connection_id="3",edge_location="mia01"} 0',
    ].join('\n');

    const parsed = parseCloudflaredMetrics(metricsSample);
    expect(parsed.version).toBe('2026.12.0');
    expect(parsed.activeConnections).toBe(4);
    expect(parsed.edgeLocations).toEqual(['gru13', 'gru19', 'gru23']);
  });
});
