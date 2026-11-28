import { Container, Info } from 'lucide-react';
import type { DockerOverview } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function DockerUnavailableCard({ overview }: { overview?: DockerOverview }) {
  return (
    <Card className="border-dashed">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Container className="h-5 w-5 text-muted-foreground" />
          <CardTitle className="text-base">Docker Engine não detectado neste host</CardTitle>
          <Badge variant="secondary" className="font-mono text-[10px]">
            {overview?.socketPath ?? '/var/run/docker.sock'}
          </Badge>
        </div>
        <CardDescription>
          {overview?.error ??
            'O socket do Docker Engine não está disponível nesta máquina. Em qualquer VM com Docker instalado e acesso ao socket, este módulo ativa automaticamente.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <p>
          O painel mantém suporte completo simultâneo para <strong>Kubernetes (K3s)</strong> e{' '}
          <strong>Docker Engine + Compose</strong>. Para habilitar em uma VM Docker, basta que o usuário do serviço
          faça parte do grupo <code>docker</code> (ou configurar <code>DOCKER_SOCKET_PATH</code> no <code>.env</code>).
        </p>
      </CardContent>
    </Card>
  );
}
