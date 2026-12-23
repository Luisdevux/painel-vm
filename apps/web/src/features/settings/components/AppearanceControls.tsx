import { Check, LayoutGrid, Moon, RotateCcw, Sun } from 'lucide-react';
import { toast } from 'sonner';
import type { OverviewSurfaceStyle, OverviewWidget } from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_APPEARANCE,
  PALETTE_OPTIONS,
  RADIUS_OPTIONS,
  sameAppearance,
  SURFACE_STYLE_OPTIONS,
} from '@/core/theme/appearance';
import { cn } from '@/core/utils/cn';
import {
  OVERVIEW_PRESETS,
  type OverviewPreset,
} from '@/features/overview/lib/overview-layout';

interface AppearanceControlsProps {
  showPresets?: boolean;
  activeWidgets?: OverviewWidget[];
  onApplyPreset?: (preset: OverviewPreset) => void;
}

function sameWidgets(a: OverviewWidget[] | undefined, b: OverviewWidget[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((w, i) => w.id === b[i]?.id && w.size === b[i]?.size);
}

function SurfacePreview({ style }: { style: OverviewSurfaceStyle }) {
  if (style === 'minimal') {
    return (
      <div aria-hidden="true" className="grid h-12 grid-cols-3 gap-2 rounded-md bg-background p-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col justify-between">
            <div className="h-1 w-full rounded bg-border" />
            <div className="h-2.5 w-4/5 rounded-xs bg-foreground/70" />
            <div className="h-0.5 w-full rounded bg-muted" />
          </div>
        ))}
      </div>
    );
  }
  if (style === 'original') {
    return (
      <div aria-hidden="true" className="flex h-12 flex-col justify-between gap-1 rounded-md bg-background p-1.5">
        <div className="grid grid-cols-4 gap-1">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-2.5 rounded-xs border bg-card" />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col justify-end rounded-xs border bg-card p-1">
              <div className="h-1.5 w-full rounded-full bg-emerald-500" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (style === 'classic') {
    return (
      <div aria-hidden="true" className="grid h-12 grid-cols-3 gap-1.5 rounded-md bg-background p-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col justify-between rounded-md border bg-card p-1.5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="h-1 w-6 rounded bg-muted-foreground/50" />
              <div className="h-1.5 w-1.5 rounded-full bg-primary" />
            </div>
            <div className="h-2 w-full rounded-full bg-primary/80" />
          </div>
        ))}
      </div>
    );
  }
  if (style === 'glass') {
    return (
      <div
        aria-hidden="true"
        className="grid h-12 grid-cols-3 gap-1.5 rounded-md bg-gradient-to-br from-primary/15 via-background to-accent/30 p-2"
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex flex-col justify-between rounded-md border border-foreground/15 bg-card/60 p-1.5 backdrop-blur-xs"
          >
            <div className="h-0.5 w-full rounded bg-primary/60" />
            <div className="h-1.5 w-3/4 rounded-full bg-foreground/50" />
          </div>
        ))}
      </div>
    );
  }
  if (style === 'compact') {
    return (
      <div aria-hidden="true" className="grid h-12 grid-cols-4 gap-1 rounded-md bg-background p-1.5">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="rounded-xs border bg-card p-1">
            <div className="h-1 w-full rounded bg-foreground/40" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div aria-hidden="true" className="grid h-12 grid-cols-3 gap-1.5 rounded-md bg-background p-2">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col justify-between rounded-md border bg-card p-1.5">
          <div className="h-1 w-5 rounded bg-muted-foreground/45" />
          <div className="h-1 w-full rounded-full bg-foreground/70" />
        </div>
      ))}
    </div>
  );
}

export function AppearanceControls({
  showPresets = false,
  activeWidgets,
  onApplyPreset,
}: AppearanceControlsProps) {
  const { appearance, patchAppearance, resetAppearance } = useTheme();
  const isDefault = sameAppearance(appearance, DEFAULT_APPEARANCE);

  const handleApplyPreset = (preset: OverviewPreset) => {
    patchAppearance({
      surfaceStyle: preset.surfaceStyle,
      ...(preset.palette ? { palette: preset.palette } : {}),
      ...(preset.radius ? { radius: preset.radius } : {}),
    });
    onApplyPreset?.(preset);
    toast.success(`Preset "${preset.name}" aplicado.`);
  };

  return (
    <div className="space-y-6">
      {/* 1. Modo claro / escuro */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Modo de Cor</h3>
            <p className="text-xs text-muted-foreground">
              Alterne entre interface escura e clara mantendo sua paleta.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isDefault}
            onClick={() => {
              resetAppearance();
              toast.success('Aparência padrão restaurada.');
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar padrão
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:max-w-xs">
          {(
            [
              { id: 'dark', label: 'Escuro', Icon: Moon },
              { id: 'light', label: 'Claro', Icon: Sun },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = appearance.mode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => patchAppearance({ mode: id })}
                className={cn(
                  'flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Paletas de cores */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-sm font-semibold">Esquema de Cores</h3>
          <p className="text-xs text-muted-foreground">
            Aplicado em todo o painel: menus, cards, botões, tabelas e destaques.
          </p>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {PALETTE_OPTIONS.map((palette) => {
            const active = appearance.palette === palette.id;
            const swatches =
              appearance.mode === 'dark' ? palette.darkSwatches : palette.lightSwatches;
            return (
              <button
                key={palette.id}
                type="button"
                aria-pressed={active}
                onClick={() => patchAppearance({ palette: palette.id })}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'bg-card hover:border-foreground/30 hover:bg-accent/30',
                )}
              >
                <span className="mt-0.5 flex shrink-0 -space-x-1" aria-hidden="true">
                  {swatches.map((hex, idx) => (
                    <span
                      key={`${palette.id}-${idx}`}
                      className="h-5 w-5 rounded-full border border-foreground/20 shadow-xs"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {palette.label}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                    {palette.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Estilo visual da Tela Inicial */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-sm font-semibold">Estilo Visual da Visão Geral</h3>
          <p className="text-xs text-muted-foreground">
            Define como os cards, barras e cabeçalhos são renderizados na tela inicial.
          </p>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {SURFACE_STYLE_OPTIONS.map((opt) => {
            const active = appearance.surfaceStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => patchAppearance({ surfaceStyle: opt.id })}
                className={cn(
                  'flex cursor-pointer flex-col gap-2 rounded-lg border p-2.5 text-left transition-colors',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'bg-card hover:border-foreground/30 hover:bg-accent/30',
                )}
              >
                <SurfacePreview style={opt.id} />
                <div className="px-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{opt.label}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {opt.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Bordas / Cantos */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-sm font-semibold">Cantos & Bordas</h3>
          <p className="text-xs text-muted-foreground">
            Ajusta o arredondamento de cards, inputs, diálogos e botões.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2.5 sm:max-w-md">
          {RADIUS_OPTIONS.map((opt) => {
            const active = appearance.radius === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => patchAppearance({ radius: opt.id })}
                className={cn(
                  'flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
                  active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn('h-3.5 w-3.5 border-2 border-current', opt.previewClass)}
                />
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. Presets da Tela Inicial */}
      {showPresets && onApplyPreset && (
        <section className="space-y-2.5 border-t pt-5">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <LayoutGrid className="h-4 w-4 text-primary" />
              Presets da Tela Inicial
            </h3>
            <p className="text-xs text-muted-foreground">
              Aplica um conjunto pronto de widgets + estilo visual. Depois você ainda pode
              arrastar, redimensionar ou adicionar/remover qualquer widget manualmente.
            </p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {OVERVIEW_PRESETS.map((preset) => {
              const styleLabel =
                SURFACE_STYLE_OPTIONS.find((s) => s.id === preset.surfaceStyle)?.label ??
                preset.surfaceStyle;
              const isCurrent =
                appearance.surfaceStyle === preset.surfaceStyle &&
                (!preset.palette || appearance.palette === preset.palette) &&
                (preset.surfaceStyle === 'original' || sameWidgets(activeWidgets, preset.widgets));
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors',
                    isCurrent
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'bg-card hover:border-foreground/30 hover:bg-accent/30',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{preset.name}</span>
                    {isCurrent ? (
                      <Badge variant="default" className="text-[10px]">
                        Em uso
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px]">
                        {preset.widgets.length} widgets
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {preset.description}
                  </p>
                  <span className="text-[10px] font-medium text-muted-foreground/80">
                    Estilo: {styleLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
