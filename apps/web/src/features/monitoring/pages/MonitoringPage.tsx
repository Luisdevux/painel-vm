import { Activity, Bell, Cloud, HardDrive } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertsPanel } from '../components/AlertsPanel';
import { CloudflareTunnelPanel } from '../components/CloudflareTunnelPanel';
import { DiskStoragePanel } from '../components/DiskStoragePanel';
import { HealthChecksPanel } from '../components/HealthChecksPanel';
import { MetricsChartsPanel } from '../components/MetricsChartsPanel';
import { useAlertsOverview } from '../hooks/use-monitoring';

export function MonitoringPage() {
  const { data: alerts } = useAlertsOverview();
  const firingCount = alerts?.activeFiringCount ?? 0;

  return (
    <div>
      <PageHeader
        title="Monitoramento & Observabilidade"
        description="Séries temporais, Disco I/O, CPU por núcleo, alertas proativos (Discord/Telegram/Webhook), Cloudflare Tunnel e SLA HTTP."
      />

      <Tabs defaultValue="metrics" className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="metrics" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Séries Temporais & Live
          </TabsTrigger>
          <TabsTrigger value="alerts" className="gap-1.5">
            <Bell className="h-3.5 w-3.5" />
            Alertas & Notificações
            {firingCount > 0 && (
              <Badge variant="destructive" className="ml-1 h-4 px-1.5 font-mono text-[10px]">
                {firingCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="disk" className="gap-1.5">
            <HardDrive className="h-3.5 w-3.5" />
            Disco & Imagens
          </TabsTrigger>
          <TabsTrigger value="network" className="gap-1.5">
            <Cloud className="h-3.5 w-3.5" />
            Cloudflare & Health-Checks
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
          <CloudflareTunnelPanel />
          <HealthChecksPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
