import { Activity, Bell, Globe, HardDrive, HeartPulse, PackageCheck } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertsPanel } from '../components/AlertsPanel';
import { DiskStoragePanel } from '../components/DiskStoragePanel';
import { HealthChecksPanel } from '../components/HealthChecksPanel';
import { ImageUpdatesPanel } from '../components/ImageUpdatesPanel';
import { MetricsChartsPanel } from '../components/MetricsChartsPanel';
import { useAlertsOverview } from '../hooks/use-monitoring';

const VALID_TABS = new Set(['metrics', 'alerts', 'disk', 'network', 'images']);

export function MonitoringPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: alerts } = useAlertsOverview();
  const firingCount = alerts?.activeFiringCount ?? 0;
  const rawTab = searchParams.get('tab') ?? 'metrics';

  if (rawTab === 'cloudflare') {
    return <Navigate to="/domains" replace />;
  }

  const normalizedTab = rawTab === 'health' ? 'network' : rawTab;
  const activeTab = VALID_TABS.has(normalizedTab) ? normalizedTab : 'metrics';

  const handleTabChange = (next: string) => {
    setSearchParams(next === 'metrics' ? {} : { tab: next }, { replace: true });
  };

  return (
    <div>
      <PageHeader
        title="Monitoramento & Observabilidade"
        description="Séries temporais, Disco I/O, alertas proativos (Discord/Slack/Telegram/ntfy/SMTP), SLA HTTP/TLS e Radar de Imagens."
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link to="/domains">
              <Globe className="h-3.5 w-3.5" />
              Domínios &amp; Cloudflare
            </Link>
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList>
          <TabsTrigger value="metrics" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Séries Temporais &amp; Live
          </TabsTrigger>
          <TabsTrigger value="alerts" className="gap-1.5">
            <Bell className="h-3.5 w-3.5" />
            Alertas &amp; Notificações
            {firingCount > 0 && (
              <Badge variant="destructive" className="ml-1 h-4 px-1.5 font-mono text-[10px]">
                {firingCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="disk" className="gap-1.5">
            <HardDrive className="h-3.5 w-3.5" />
            Disco &amp; Limpeza
          </TabsTrigger>
          <TabsTrigger value="network" className="gap-1.5">
            <HeartPulse className="h-3.5 w-3.5" />
            Health-Checks &amp; SLA
          </TabsTrigger>
          <TabsTrigger value="images" className="gap-1.5">
            <PackageCheck className="h-3.5 w-3.5" />
            Radar de Imagens
          </TabsTrigger>
        </TabsList>

        <TabsContent value="metrics">
          <MetricsChartsPanel />
        </TabsContent>

        <TabsContent value="alerts">
          <AlertsPanel />
        </TabsContent>

        <TabsContent value="disk">
          <DiskStoragePanel />
        </TabsContent>

        <TabsContent value="network" className="space-y-4">
          <HealthChecksPanel />
        </TabsContent>

        <TabsContent value="images">
          <ImageUpdatesPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
