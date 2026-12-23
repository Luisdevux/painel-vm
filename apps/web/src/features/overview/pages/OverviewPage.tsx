import { useState } from 'react';
import { KeyRound, LayoutDashboard, Palette } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSudo } from '@/app/providers/SudoProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Notice } from '@/components/shared/Notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatUptimeDetailed } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { AppearanceControls } from '@/features/settings/components/AppearanceControls';
import { OriginalOverviewContent } from '../components/OriginalOverviewContent';
import { WidgetGrid } from '../components/WidgetGrid';
import { WidgetPicker } from '../components/WidgetPicker';
import { useSystemStatus } from '../hooks/use-overview';
import { useOverviewLayout } from '../hooks/use-overview-layout';
import { toggleWidget } from '../lib/overview-layout';

export function OverviewPage() {
  const { data: session } = useAuthSession();
  const { data: status } = useSystemStatus();
  const { requestSudo } = useSudo();
  const { appearance, patchAppearance } = useTheme();
  const layout = useOverviewLayout();
  const [editing, setEditing] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);

  const needsPin = session && !session.pinConfigured;
  const isOriginal = appearance.surfaceStyle === 'original' && !editing;

  const startEditing = () => {
    if (appearance.surfaceStyle === 'original') {
      patchAppearance({ surfaceStyle: 'classic' });
    }
    setEditing(true);
  };

  return (
    <div className="space-y-2 text-sm">
      <PageHeader
        className="mb-0"
        title={isOriginal ? 'Visão Geral da VM' : 'Visão Geral'}
        description={
          status
            ? `${status.hostname} · ${formatUptimeDetailed(status.uptimeSeconds)}`
            : isOriginal
              ? 'Telemetria em tempo real, saúde do ecossistema e segurança do host Linux.'
              : 'Saúde e uso do servidor em tempo real'
        }
        actions={
          editing ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={layout.restoreDefault}
                disabled={!layout.isCustomized}
              >
                Restaurar padrão
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  layout.flush();
                  setEditing(false);
                }}
              >
                Concluir
              </Button>
            </>
          ) : (
            <>
              {needsPin && (
                <Button size="sm" onClick={() => void requestSudo()}>
                  <KeyRound className="h-3.5 w-3.5" />
                  Configurar PIN
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setThemesOpen(true)}>
                <Palette className="h-3.5 w-3.5" />
                Temas & Estilo
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={startEditing}
                disabled={layout.isLoading || layout.loadFailed}
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Personalizar
              </Button>
              {isOriginal && (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/monitoring">Gráficos &amp; Saúde</Link>
                </Button>
              )}
              <Button size="sm" asChild>
                <Link to="/deploy">Subir aplicativo</Link>
              </Button>
            </>
          )
        }
      />

      {!isOriginal && (
        layout.isUnsaved ? (
          <Notice
            tone="warning"
            action={
              <Button
                size="sm"
                variant="outline"
                disabled={layout.isSaving}
                onClick={() => !layout.isSaving && layout.retrySave()}
              >
                {layout.isSaving ? 'Salvando…' : 'Salvar na conta'}
              </Button>
            }
          >
            Esta arrumação está salva apenas neste navegador.
          </Notice>
        ) : (
          layout.loadFailed && (
            <Notice
              tone="warning"
              action={
                <Button size="sm" variant="outline" onClick={layout.reload}>
                  Tentar de novo
                </Button>
              }
            >
              Não foi possível buscar sua arrumação. Exibindo o layout padrão.
            </Notice>
          )
        )
      )}

      {editing && (
        <WidgetPicker
          widgets={layout.widgets}
          onToggle={(id) => layout.change(toggleWidget(layout.widgets, id))}
        />
      )}

      {isOriginal ? (
        <OriginalOverviewContent />
      ) : layout.isLoading ? (
        <Skeleton className="mt-5 h-72 w-full" />
      ) : layout.widgets.length === 0 ? (
        <p className="py-12 text-center text-xs text-muted-foreground">
          Nenhum widget na tela. {editing ? 'Adicione acima.' : 'Clique em Personalizar para adicionar.'}
        </p>
      ) : (
        <WidgetGrid widgets={layout.widgets} editing={editing} onChange={layout.change} />
      )}

      <Dialog open={themesOpen} onOpenChange={setThemesOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-primary" />
              Temas, Cores & Presets
            </DialogTitle>
            <DialogDescription>
              As mudanças são aplicadas na hora com preview ao vivo e salvas automaticamente na sua
              conta.
            </DialogDescription>
          </DialogHeader>
          <AppearanceControls
            showPresets
            activeWidgets={layout.widgets}
            onApplyPreset={(preset) => {
              layout.change(preset.widgets);
              layout.flush();
            }}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setThemesOpen(false);
                if (!layout.isLoading && !layout.loadFailed) startEditing();
              }}
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              Ajustar widgets manualmente
            </Button>
            <Button type="button" onClick={() => setThemesOpen(false)}>
              Concluir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
