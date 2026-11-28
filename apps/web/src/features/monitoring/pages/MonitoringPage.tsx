import { Activity, Cloud, HardDrive } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CloudflareTunnelPanel } from '../components/CloudflareTunnelPanel';
import { DiskStoragePanel } from '../components/DiskStoragePanel';
import { HealthChecksPanel } from '../components/HealthChecksPanel';
import { MetricsChartsPanel } from '../components/MetricsChartsPanel';

export function MonitoringPage() {
  return (
    <div>
      <PageHeader
        title="Monitoramento & Observabilidade"
        description="Séries temporais no MongoDB Atlas, armazenamento/containerd, Cloudflare Tunnel e health-checks HTTP."
      />

      <Tabs defaultValue="metrics" className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="metrics" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Séries Temporais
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
