import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Image as ImageIcon,
  Paintbrush,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type { MinecraftLivePing, MinecraftPropertiesResponse } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/core/api/api-client';
import { useDraftStatus } from '@/core/hooks/use-draft-status';
import { queryKeys } from '@/core/query/query-client';
import { appsApi } from '../api/apps.api';

const MC_COLORS: Array<{ code: string; name: string; hex: string }> = [
  { code: '0', name: 'Preto', hex: '#000000' },
  { code: '1', name: 'Azul Escuro', hex: '#0000AA' },
  { code: '2', name: 'Verde Escuro', hex: '#00AA00' },
  { code: '3', name: 'Ciano Escuro', hex: '#00AAAA' },
  { code: '4', name: 'Vermelho Escuro', hex: '#AA0000' },
  { code: '5', name: 'Roxo', hex: '#AA00AA' },
  { code: '6', name: 'Dourado', hex: '#FFAA00' },
  { code: '7', name: 'Cinza', hex: '#AAAAAA' },
  { code: '8', name: 'Cinza Escuro', hex: '#555555' },
  { code: '9', name: 'Azul', hex: '#5555FF' },
  { code: 'a', name: 'Verde', hex: '#55FF55' },
  { code: 'b', name: 'Ciano', hex: '#55FFFF' },
  { code: 'c', name: 'Vermelho', hex: '#FF5555' },
  { code: 'd', name: 'Rosa', hex: '#FF55FF' },
  { code: 'e', name: 'Amarelo', hex: '#FFFF55' },
  { code: 'f', name: 'Branco', hex: '#FFFFFF' },
];

const MC_COLOR_MAP = new Map(MC_COLORS.map((c) => [c.code, c.hex]));

const MC_FORMATS: Array<{ code: string; label: string; title: string }> = [
  { code: 'l', label: 'B', title: 'Negrito (§l)' },
  { code: 'o', label: 'I', title: 'Itálico (§o)' },
  { code: 'n', label: 'U', title: 'Sublinhado (§n)' },
  { code: 'm', label: 'S', title: 'Riscado (§m)' },
  { code: 'r', label: 'Reset', title: 'Resetar estilo (§r)' },
];

export function decodePropertiesMotd(raw: string): string {
  return raw
    .replace(/\\u00[aA]7/g, '§')
    .replace(/\\n/g, '\n')
    .replace(/\\:/g, ':')
    .replace(/\\=/g, '=');
}

export function encodePropertiesMotd(visual: string): string {
  return visual
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n')
    .replace(/§/g, '\\u00A7');
}

function renderMotdLine(line: string): ReactNode {
  const normalized = line.replace(/\\u00a7/gi, '§');
  const spans: Array<{
    text: string;
    color?: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
  }> = [];

  let color: string | undefined;
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let buf = '';

  const flush = () => {
    if (buf.length > 0) {
      spans.push({ text: buf, color, bold, italic, underline, strike });
      buf = '';
    }
  };

  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i] === '§' && i + 1 < normalized.length) {
      const code = normalized[i + 1]!.toLowerCase();
      if (MC_COLOR_MAP.has(code)) {
        flush();
        color = MC_COLOR_MAP.get(code);
        bold = false;
        italic = false;
        underline = false;
        strike = false;
        i += 1;
        continue;
      }
      if (code === 'l') {
        flush();
        bold = true;
        i += 1;
        continue;
      }
      if (code === 'o') {
        flush();
        italic = true;
        i += 1;
        continue;
      }
      if (code === 'n') {
        flush();
        underline = true;
        i += 1;
        continue;
      }
      if (code === 'm') {
        flush();
        strike = true;
        i += 1;
        continue;
      }
      if (code === 'r') {
        flush();
        color = undefined;
        bold = false;
        italic = false;
        underline = false;
        strike = false;
        i += 1;
        continue;
      }
    }
    buf += normalized[i];
  }
  flush();

  if (spans.length === 0) return <span>&nbsp;</span>;

  return spans.map((s, idx) => (
    <span
      key={idx}
      style={{
        color: s.color ?? '#AAAAAA',
        fontWeight: s.bold ? 700 : 400,
        fontStyle: s.italic ? 'italic' : 'normal',
        textDecoration:
          s.underline && s.strike
            ? 'underline line-through'
            : s.underline
              ? 'underline'
              : s.strike
                ? 'line-through'
                : 'none',
      }}
    >
      {s.text}
    </span>
  ));
}

function resizeImageTo64Png(file: File, pixelArt: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D indisponível no navegador.');
        ctx.imageSmoothingEnabled = !pixelArt;
        ctx.imageSmoothingQuality = pixelArt ? 'low' : 'high';
        // Recorte central quadrado (cover) para manter proporção sem distorcer
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = Math.floor((img.naturalWidth - side) / 2);
        const sy = Math.floor((img.naturalHeight - side) / 2);
        ctx.clearRect(0, 0, 64, 64);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, 64, 64);
        resolve(canvas.toDataURL('image/png'));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível decodificar a imagem selecionada.'));
    };
    img.src = objectUrl;
  });
}

interface MinecraftIdentityPanelProps {
  serverName: string;
  hasIcon: boolean;
  iconVersion: number;
  onIconChanged: () => void;
  ping?: MinecraftLivePing;
  properties?: MinecraftPropertiesResponse;
}

export function MinecraftIdentityPanel({
  serverName,
  hasIcon,
  iconVersion,
  onIconChanged,
  ping,
  properties,
}: MinecraftIdentityPanelProps) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const line1Ref = useRef<HTMLInputElement | null>(null);
  const line2Ref = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pixelArtMode, setPixelArtMode] = useState(false);
  const [stagedIconDataUrl, setStagedIconDataUrl] = useState<string | null>(null);

  const [motdLine1, setMotdLine1] = useState('');
  const [motdLine2, setMotdLine2] = useState('');
  const [activeLine, setActiveLine] = useState<1 | 2>(1);
  const motdDraft = useDraftStatus();

  const currentPropsMotd = useMemo(() => {
    const raw = properties?.entries.find((e) => e.key === 'motd')?.value ?? '';
    return decodePropertiesMotd(raw);
  }, [properties]);

  useEffect(() => {
    if (!motdDraft.dirty && properties) {
      const [l1 = '', l2 = ''] = currentPropsMotd.split('\n');
      setMotdLine1(l1);
      setMotdLine2(l2);
    }
  }, [currentPropsMotd, motdDraft.dirty, properties]);

  useEffect(() => {
    if (!selectedFile) return;
    let active = true;
    void resizeImageTo64Png(selectedFile, pixelArtMode)
      .then((dataUrl) => {
        if (active) setStagedIconDataUrl(dataUrl);
      })
      .catch((err) => {
        if (active) toast.error(err instanceof Error ? err.message : 'Erro ao processar imagem.');
      });
    return () => {
      active = false;
    };
  }, [selectedFile, pixelArtMode]);

  const uploadIconMutation = useMutation({
    mutationFn: (dataBase64: string) => appsApi.uploadMinecraftIcon(dataBase64),
    onSuccess: (res) => {
      toast.success(
        `server-icon.png atualizado (${res.width}×${res.height}, ${(res.sizeBytes / 1024).toFixed(1)} KiB). Reinicie o servidor para refletir no multiplayer.`,
      );
      setSelectedFile(null);
      setStagedIconDataUrl(null);
      onIconChanged();
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar server-icon.png.'),
  });

  const deleteIconMutation = useMutation({
    mutationFn: appsApi.deleteMinecraftIcon,
    onSuccess: () => {
      toast.success('server-icon.png removido.');
      setSelectedFile(null);
      setStagedIconDataUrl(null);
      onIconChanged();
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover server-icon.png.'),
  });

  const saveMotdMutation = useMutation({
    mutationFn: (vars: { encoded: string; revision: number }) =>
      // Usa merge: true para atualizar exclusivamente 'motd' sem risco de apagar outras chaves de server.properties
      appsApi.updateProperties([{ key: 'motd', value: vars.encoded }], { merge: true }),
    onSuccess: (_, vars) => {
      qc.setQueryData<MinecraftPropertiesResponse>(queryKeys.apps.minecraftProperties, (prev) => {
        if (!prev) return prev;
        const hasMotd = prev.entries.some((e) => e.key === 'motd');
        const entries = hasMotd
          ? prev.entries.map((e) => (e.key === 'motd' ? { ...e, value: vars.encoded } : e))
          : [...prev.entries, { key: 'motd', value: vars.encoded }];
        return { ...prev, entries };
      });
      motdDraft.markSaved(vars.revision);
      toast.success('MOTD salvo em server.properties! Reinicie o servidor para aplicar.');
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftProperties });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar MOTD.'),
  });

  const insertFormatCode = (code: string) => {
    const token = `§${code}`;
    const input = activeLine === 1 ? line1Ref.current : line2Ref.current;
    const currentVal = activeLine === 1 ? motdLine1 : motdLine2;
    const setter = activeLine === 1 ? setMotdLine1 : setMotdLine2;
    const start = input?.selectionStart ?? currentVal.length;
    const end = input?.selectionEnd ?? currentVal.length;
    const nextVal = `${currentVal.slice(0, start)}${token}${currentVal.slice(end)}`;
    motdDraft.touch();
    setter(nextVal);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const previewIconSrc = stagedIconDataUrl ?? (hasIcon ? appsApi.minecraftIconUrl(iconVersion) : null);
  const maxPlayersProp = properties?.entries.find((e) => e.key === 'max-players')?.value ?? '20';
  const onlineCount = ping?.online ? ping.playersOnline : 0;
  const maxCount = ping?.online && ping.playersMax > 0 ? ping.playersMax : Number(maxPlayersProp) || 20;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Paintbrush className="h-4 w-4 text-primary" />
              Identidade Visual — Ícone 64×64 &amp; MOTD do Servidor
            </CardTitle>
            <CardDescription className="text-xs">
              Troque o <code>server-icon.png</code> com recorte automático 64×64 no navegador e edite o MOTD com cores oficiais do Minecraft.
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-[10px]">
            {ping?.online
              ? `Live SLP · ${ping.latencyMs ? `${ping.latencyMs} ms` : 'Online'}`
              : 'Prévia Offline'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Prévia fiel à lista de servidores Multiplayer do Minecraft */}
        <div className="rounded-lg border border-zinc-800 bg-[#141417] p-3.5 text-zinc-100">
          <div className="flex items-start gap-3.5">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded border border-zinc-700 bg-zinc-900">
              {previewIconSrc ? (
                <img
                  src={previewIconSrc}
                  alt="Ícone do servidor Minecraft"
                  className="h-16 w-16 object-cover"
                  style={{ imageRendering: pixelArtMode ? 'pixelated' : 'auto' }}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-600">
                  <ImageIcon className="h-7 w-7" />
                </div>
              )}
              {stagedIconDataUrl && (
                <span className="absolute bottom-0 inset-x-0 bg-amber-500/90 text-center font-mono text-[9px] font-bold text-black">
                  PRÉVIA
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-sm font-semibold text-zinc-100">
                  {serverName}
                </span>
                <div className="flex shrink-0 items-center gap-2 font-mono text-xs text-zinc-400">
                  <span>
                    <strong className="text-zinc-100">{onlineCount}</strong>/{maxCount}
                  </span>
                  <div
                    className="flex items-end gap-[2px]"
                    title={ping?.latencyMs ? `Latência: ${ping.latencyMs} ms` : 'Status da conexão'}
                  >
                    {[6, 9, 12, 15].map((h, i) => (
                      <span
                        key={h}
                        style={{ height: `${h}px` }}
                        className={`w-[3px] rounded-xs ${
                          ping?.online
                            ? (ping.latencyMs ?? 20) < 150 || i < 3
                              ? 'bg-emerald-500'
                              : 'bg-zinc-600'
                            : 'bg-zinc-700'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-1 space-y-0.5 font-mono text-xs leading-snug">
                <div className="truncate">{renderMotdLine(motdLine1 || 'A Minecraft Server')}</div>
                <div className="truncate">{renderMotdLine(motdLine2)}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Bloco Esquerdo: Upload & Recorte de server-icon.png */}
          <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5 text-xs lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Ícone do Servidor (server-icon.png)</span>
              <Badge variant={hasIcon ? 'success' : 'secondary'} className="text-[10px]">
                {hasIcon ? 'Ativo' : 'Padrão'}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Envie qualquer PNG, JPG ou WebP — o painel centraliza e converte automaticamente para{' '}
              <code>64×64 PNG</code> (máx. 64 KiB).
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setSelectedFile(file);
                e.target.value = '';
              }}
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" /> Escolher Imagem
              </Button>
              <Button
                type="button"
                size="sm"
                variant={pixelArtMode ? 'secondary' : 'ghost'}
                className="h-8 text-xs"
                onClick={() => setPixelArtMode((v) => !v)}
                title="Alterna suavização do redimensionamento 64×64"
              >
                Modo: {pixelArtMode ? 'Pixel-Art' : 'Suave'}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {stagedIconDataUrl && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    disabled={uploadIconMutation.isPending}
                    onClick={() => uploadIconMutation.mutate(stagedIconDataUrl)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {uploadIconMutation.isPending ? 'Enviando...' : 'Aplicar Ícone (PIN)'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSelectedFile(null);
                      setStagedIconDataUrl(null);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Cancelar
                  </Button>
                </>
              )}

              {hasIcon && !stagedIconDataUrl && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-rose-500 hover:text-rose-500"
                  disabled={deleteIconMutation.isPending}
                  onClick={async () => {
                    if (await confirm('Remover o arquivo server-icon.png do servidor?')) {
                      deleteIconMutation.mutate();
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remover Ícone (PIN)
                </Button>
              )}
            </div>
          </div>

          {/* Bloco Direito: Editor Visual de MOTD */}
          <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5 text-xs lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">Editor Visual de MOTD (2 linhas)</span>
              <span className="text-[11px] text-muted-foreground">
                Clique numa cor/estilo para inserir na linha {activeLine}
              </span>
            </div>

            {/* Paleta de 16 cores + formatos */}
            <div className="flex flex-wrap items-center gap-1">
              {MC_COLORS.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  title={`${c.name} (§${c.code})`}
                  aria-label={`Inserir cor ${c.name}`}
                  onClick={() => insertFormatCode(c.code)}
                  className="h-5 w-5 rounded border border-border transition-transform hover:scale-110"
                  style={{ backgroundColor: c.hex }}
                />
              ))}
              <span className="mx-1 h-4 w-px bg-border" />
              {MC_FORMATS.map((f) => (
                <Button
                  key={f.code}
                  type="button"
                  size="sm"
                  variant="outline"
                  title={f.title}
                  className="h-6 px-2 font-mono text-[11px]"
                  onClick={() => insertFormatCode(f.code)}
                >
                  {f.label}
                </Button>
              ))}
            </div>

            <div className="space-y-2">
              <Input
                ref={line1Ref}
                value={motdLine1}
                onFocus={() => setActiveLine(1)}
                onChange={(e) => {
                  motdDraft.touch();
                  setMotdLine1(e.target.value);
                }}
                placeholder="Linha 1 — ex: §6§lValley SMP §7• §a1.20.1"
                className="h-8 font-mono text-xs"
              />
              <Input
                ref={line2Ref}
                value={motdLine2}
                onFocus={() => setActiveLine(2)}
                onChange={(e) => {
                  motdDraft.touch();
                  setMotdLine2(e.target.value);
                }}
                placeholder="Linha 2 (opcional) — ex: §7Sobrevivência com mods & eventos"
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                Converte automaticamente <code>§</code> para <code>\u00A7</code> no <code>server.properties</code>.
              </span>
              <Button
                type="button"
                size="sm"
                disabled={saveMotdMutation.isPending || !motdDraft.dirty || !properties}
                onClick={() => {
                  const combined = motdLine2.length > 0 ? `${motdLine1}\n${motdLine2}` : motdLine1;
                  saveMotdMutation.mutate({
                    encoded: encodePropertiesMotd(combined),
                    revision: motdDraft.currentRevision(),
                  });
                }}
              >
                <Save className="h-3.5 w-3.5" />
                {saveMotdMutation.isPending ? 'Salvando...' : 'Salvar MOTD (PIN)'}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
