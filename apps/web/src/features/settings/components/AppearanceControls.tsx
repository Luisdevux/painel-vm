import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  LayoutGrid,
  Moon,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CustomThemeTokens,
  OverviewSurfaceStyle,
  OverviewWidget,
} from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  BAR_STYLE_OPTIONS,
  CONTENT_WIDTH_OPTIONS,
  DEFAULT_APPEARANCE,
  DENSITY_OPTIONS,
  exportAppearanceJson,
  FONT_FAMILY_OPTIONS,
  getPaletteBaseTokens,
  PALETTE_OPTIONS,
  parseAppearanceJson,
  RADIUS_OPTIONS,
  sameAppearance,
  SIDEBAR_STYLE_OPTIONS,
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

const CUSTOM_COLOR_FIELDS: ReadonlyArray<{
  key: Exclude<keyof CustomThemeTokens, 'radiusPx'>;
  label: string;
  hint: string;
}> = [
  { key: 'background', label: 'Fundo', hint: 'Área principal da página' },
  { key: 'card', label: 'Cards / Superfícies', hint: 'Cards, menus e modais' },
  { key: 'foreground', label: 'Texto principal', hint: 'Títulos e valores' },
  { key: 'mutedForeground', label: 'Texto secundário', hint: 'Descrições e rótulos' },
  { key: 'primary', label: 'Cor primária', hint: 'Destaques, foco e botões' },
  { key: 'accent', label: 'Hover / Acento', hint: 'Itens selecionados e hover' },
  { key: 'border', label: 'Bordas', hint: 'Contornos e divisórias' },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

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

function SegmentedRow<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div>
        <div className="text-xs font-semibold text-foreground">{label}</div>
        <div className="text-[11px] text-muted-foreground">{hint}</div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt.id)}
              className={cn(
                'cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ColorTokenField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  // Mantém o campo sincronizado quando um template base ou importação altera o valor
  const syncedValue = draft.toLowerCase() === value.toLowerCase() ? draft : HEX_RE.test(draft) ? value : draft;

  return (
    <div className="space-y-1 rounded-lg border bg-background/50 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-foreground">{label}</div>
          <div className="truncate text-[10px] text-muted-foreground">{hint}</div>
        </div>
        <input
          type="color"
          aria-label={`Escolher cor de ${label}`}
          value={HEX_RE.test(value) ? value : '#000000'}
          onChange={(e) => {
            const next = e.target.value.toLowerCase();
            setDraft(next);
            onChange(next);
          }}
          className="h-8 w-10 shrink-0 cursor-pointer rounded border border-input bg-transparent p-0.5"
        />
      </div>
      <Input
        aria-label={`Código hexadecimal de ${label}`}
        value={syncedValue}
        onChange={(e) => {
          const raw = e.target.value.trim();
          setDraft(raw);
          if (HEX_RE.test(raw)) {
            onChange(raw.toLowerCase());
          }
        }}
        onBlur={() => setDraft(value)}
        placeholder="#000000"
        className="h-7 font-mono text-[11px]"
      />
    </div>
  );
}

export function AppearanceControls({
  showPresets = false,
  activeWidgets,
  onApplyPreset,
}: AppearanceControlsProps) {
  const { appearance, setAppearance, patchAppearance, resetAppearance } = useTheme();
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');
  const isDefault = sameAppearance(appearance, DEFAULT_APPEARANCE);

  const activeCustomTokens: CustomThemeTokens =
    appearance.customTheme ?? getPaletteBaseTokens('charcoal', appearance.mode);

  const selectPalette = (id: (typeof PALETTE_OPTIONS)[number]['id']) => {
    if (id === 'custom') {
      patchAppearance({
        palette: 'custom',
        customTheme:
          appearance.customTheme ?? getPaletteBaseTokens(appearance.palette, appearance.mode),
      });
      return;
    }
    patchAppearance({ palette: id });
  };

  const updateCustomToken = (patch: Partial<CustomThemeTokens>) => {
    patchAppearance({
      palette: 'custom',
      customTheme: {
        ...activeCustomTokens,
        ...patch,
      },
    });
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(exportAppearanceJson(appearance));
      toast.success('Tema copiado em JSON!');
    } catch {
      toast.error('Não foi possível acessar a área de transferência.');
    }
  };

  const handleImportJson = () => {
    const parsed = parseAppearanceJson(importJson);
    if (!parsed) {
      toast.error('JSON de tema inválido. Verifique as cores hex (#rrggbb) e os campos.');
      return;
    }
    setAppearance(parsed);
    setImportOpen(false);
    setImportJson('');
    toast.success('Tema importado e aplicado!');
  };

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
            Escolha uma paleta pronta ou clique em <strong>Personalizado</strong> para criar a sua.
          </p>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {PALETTE_OPTIONS.map((palette) => {
            const active = appearance.palette === palette.id;
            const swatches =
              palette.id === 'custom' && appearance.customTheme
                ? ([
                    appearance.customTheme.background,
                    appearance.customTheme.card,
                    appearance.customTheme.primary,
                  ] as const)
                : appearance.mode === 'dark'
                  ? palette.darkSwatches
                  : palette.lightSwatches;
            return (
              <button
                key={palette.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectPalette(palette.id)}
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

        {/* Estúdio do Tema 100% Personalizado */}
        {appearance.palette === 'custom' && (
          <div className="mt-3 space-y-4 rounded-xl border border-primary/30 bg-muted/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Palette className="h-4 w-4 text-primary" />
                  Estúdio do Tema Personalizado
                </h4>
                <p className="text-xs text-muted-foreground">
                  Ajuste cada cor e o raio das bordas ao vivo. Contraste de texto em botões é
                  calculado automaticamente (WCAG).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => void handleCopyJson()}>
                  <Copy className="h-3.5 w-3.5" />
                  Copiar JSON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setImportOpen((v) => !v)}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar JSON
                </Button>
              </div>
            </div>

            {importOpen && (
              <div className="space-y-2 rounded-lg border bg-card p-3">
                <label htmlFor="custom-theme-json" className="text-xs font-medium text-muted-foreground">
                  Cole aqui um JSON exportado anteriormente:
                </label>
                <textarea
                  id="custom-theme-json"
                  rows={5}
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                  placeholder='{"mode":"dark","palette":"custom",...}'
                  className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setImportOpen(false)}>
                    Cancelar
                  </Button>
                  <Button type="button" size="sm" onClick={handleImportJson}>
                    <Download className="h-3.5 w-3.5" />
                    Aplicar JSON
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                Começar a partir de uma paleta pronta:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PALETTE_OPTIONS.filter((p) => p.id !== 'custom').map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      updateCustomToken(getPaletteBaseTokens(p.id, appearance.mode));
                      toast.success(`Base "${p.label}" carregada no editor.`);
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-[11px] font-medium transition-colors hover:border-primary/40 hover:bg-accent/50"
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full border border-foreground/20"
                      style={{
                        backgroundColor:
                          appearance.mode === 'dark' ? p.darkSwatches[2] : p.lightSwatches[2],
                      }}
                    />
                    {p.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {CUSTOM_COLOR_FIELDS.map((field) => (
                <ColorTokenField
                  key={field.key}
                  label={field.label}
                  hint={field.hint}
                  value={activeCustomTokens[field.key]}
                  onChange={(hex) => updateCustomToken({ [field.key]: hex })}
                />
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="custom-radius-slider" className="font-medium text-foreground">
                  Raio exato das bordas
                </label>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {activeCustomTokens.radiusPx}px
                </span>
              </div>
              <input
                id="custom-radius-slider"
                type="range"
                min={0}
                max={24}
                step={1}
                value={activeCustomTokens.radiusPx}
                onChange={(e) => updateCustomToken({ radiusPx: Number(e.target.value) })}
                className="w-full cursor-pointer accent-primary"
              />
              <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                <span>0px (reto)</span>
                <span>10px (padrão)</span>
                <span>24px (bem redondo)</span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Layout, Tipografia & Detalhes (vale para todos os temas) */}
      <section className="space-y-4 border-t pt-5">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            Layout, Tipografia & Detalhes
          </h3>
          <p className="text-xs text-muted-foreground">
            Ajustes globais aplicados em todas as páginas do painel — combináveis com qualquer tema.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <SegmentedRow
            label="Largura das páginas"
            hint="Mantém todas as telas alinhadas no mesmo padrão."
            value={appearance.contentWidth}
            options={CONTENT_WIDTH_OPTIONS}
            onChange={(contentWidth) => patchAppearance({ contentWidth })}
          />
          <SegmentedRow
            label="Densidade"
            hint="Ajusta o espaçamento interno e a escala de leitura."
            value={appearance.density}
            options={DENSITY_OPTIONS}
            onChange={(density) => patchAppearance({ density })}
          />
          <SegmentedRow
            label="Tipografia"
            hint="Escolha entre fonte moderna, do sistema ou monoespaçada."
            value={appearance.fontFamily}
            options={FONT_FAMILY_OPTIONS}
            onChange={(fontFamily) => patchAppearance({ fontFamily })}
          />
          <SegmentedRow
            label="Barra lateral"
            hint="Superfície do menu de navegação esquerdo."
            value={appearance.sidebarStyle}
            options={SIDEBAR_STYLE_OPTIONS}
            onChange={(sidebarStyle) => patchAppearance({ sidebarStyle })}
          />
          <SegmentedRow
            label="Cor das barrinhas"
            hint="Barras de CPU, RAM, Disco e Carga em uso normal."
            value={appearance.barStyle}
            options={BAR_STYLE_OPTIONS}
            onChange={(barStyle) => patchAppearance({ barStyle })}
          />
        </div>
      </section>

      {/* 4. Estilo visual da Tela Inicial */}
      <section className="space-y-2.5 border-t pt-5">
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

      {/* 5. Bordas / Cantos (atalho rápido para paletas prontas) */}
      {appearance.palette !== 'custom' && (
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
      )}

      {/* 6. Presets da Tela Inicial */}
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
