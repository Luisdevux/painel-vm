import { Construction } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface ModulePlaceholderPageProps {
  title: string;
  phase: number;
  description: string;
  plannedFeatures: string[];
}

export function ModulePlaceholderPage({
  title,
  phase,
  description,
  plannedFeatures,
}: ModulePlaceholderPageProps) {
  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        actions={
          <Badge variant="info" className="font-mono">
            Planejado — Fase {phase}
          </Badge>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Construction className="h-4 w-4 text-amber-500" />
            Módulo em Construção na Fase {phase}
          </CardTitle>
          <CardDescription>
            A fundação (auth Cloudflare Access, PIN sudo-mode, Mongoose Atlas e layout shadcn/ui) já está ativa.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
            {plannedFeatures.map((feat) => (
              <li key={feat}>{feat}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
