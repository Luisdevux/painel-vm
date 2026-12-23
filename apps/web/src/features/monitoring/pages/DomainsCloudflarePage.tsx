import { Activity, Globe, Server, Store } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { PROXY_TAB_ID } from '@/components/layout/navigation';
import { useSidebarLayout } from '@/components/layout/use-sidebar-layout';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CloudflareTunnelPanel } from '../components/CloudflareTunnelPanel';
import { ReverseProxyPanel } from '../components/ReverseProxyPanel';

const VALID_TABS = new Set(['cloudflare', 'proxy']);

export function DomainsCloudflarePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { hidden } = useSidebarLayout();
  const rawTab = searchParams.get('tab') ?? 'cloudflare';
  const activeTab = VALID_TABS.has(rawTab) ? rawTab : 'cloudflare';
  const showProxyTab = !hidden.includes(PROXY_TAB_ID) || activeTab === 'proxy';

  const handleTabChange = (next: string) => {
    setSearchParams(next === 'cloudflare' ? {} : { tab: next }, { replace: true });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Domínios, Cloudflare & Proxy Reverso"
        description="Publique aplicações com HTTPS automático via Cloudflare Tunnel ou gerencie proxies nativos (Caddy / Nginx) com validação preflight."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" asChild>
              <Link to="/deploy">
                <Store className="h-3.5 w-3.5" />
                Publicar Novo App
              </Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link to="/monitoring?tab=network">
                <Activity className="h-3.5 w-3.5" />
                Health-Checks SLA
              </Link>
            </Button>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList>
          <TabsTrigger value="cloudflare" className="gap-1.5">
            <Globe className="h-3.5 w-3.5" />
            Cloudflare Tunnel &amp; DNS
          </TabsTrigger>
          {showProxyTab && (
            <TabsTrigger value="proxy" className="gap-1.5">
              <Server className="h-3.5 w-3.5" />
              Proxy Reverso (Caddy / Nginx)
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="cloudflare" className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-lg border bg-card/60 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Globe className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 leading-relaxed">
              <span className="font-medium text-foreground">Como funciona o acesso HTTPS sem abrir portas:</span>{' '}
              o daemon <code className="font-mono">cloudflared</code> conecta a VM à rede da Cloudflare por saída segura.
              Ao publicar um subdomínio aqui (ou pelo assistente App Store &amp; Deploy), o tráfego HTTPS chega com certificado
              SSL automático até o K3s Traefik ou até uma porta local Docker.
              <InfoTip
                className="ml-1.5 align-middle"
                text="Publicar via Cloudflare Tunnel evita expor portas 80/443 diretamente no IP público da VM e protege contra scans automáticos e DDoS."
              />
            </div>
          </div>

          <CloudflareTunnelPanel />
        </TabsContent>

        <TabsContent value="proxy">
          <ReverseProxyPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
