import { Palette } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useOverviewLayout } from '@/features/overview/hooks/use-overview-layout';
import { AppearanceControls } from './AppearanceControls';

export function SettingsAppearanceTab() {
  const layout = useOverviewLayout();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="h-4 w-4 text-primary" />
          Aparência, Cores & Presets
        </CardTitle>
        <CardDescription>
          Personalize o esquema de cores global do painel, o estilo visual da tela inicial e
          aplique layouts prontos. Salvo automaticamente na sua conta e neste navegador.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <AppearanceControls
          showPresets
          activeWidgets={layout.widgets}
          onApplyPreset={(preset) => {
            layout.change(preset.widgets);
            layout.flush();
          }}
        />
      </CardContent>
    </Card>
  );
}
