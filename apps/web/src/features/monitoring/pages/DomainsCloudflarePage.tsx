import { Activity, Globe, Store } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { CloudflareTunnelPanel } from '../components/CloudflareTunnelPanel';

export function DomainsCloudflarePage() {
  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        title="Domínios & Cloudflare Tunnel"
        description="Publique aplicações com HTTPS automático, gerencie rotas do túnel e registros DNS sem abrir portas no firewall da VM."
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
    </div>
  );
}
