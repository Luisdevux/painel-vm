import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, PackagePlus, Search, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { MinecraftModrinthSearchResponse } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { appsApi } from '../api/apps.api';

interface MinecraftModrinthPanelProps {
  detectedLoader?: string | null;
  detectedMcVersion?: string | null;
}

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function MinecraftModrinthPanel({
  detectedLoader,
  detectedMcVersion,
}: MinecraftModrinthPanelProps) {
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [gameVersion, setGameVersion] = useState(detectedMcVersion ?? '');
  const [loader, setLoader] = useState(detectedLoader ?? '');
  const [results, setResults] = useState<MinecraftModrinthSearchResponse | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);

  useEffect(() => {
    if (detectedMcVersion) setGameVersion((prev) => prev || detectedMcVersion);
  }, [detectedMcVersion]);

  useEffect(() => {
    if (detectedLoader) setLoader((prev) => prev || detectedLoader);
  }, [detectedLoader]);

  const searchMutation = useMutation({
    mutationFn: () =>
      appsApi.searchModrinth({
        q: query.trim(),
        gameVersion: gameVersion.trim(),
        loader: loader.trim(),
      }),
    onSuccess: (data) => setResults(data),
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao buscar no Modrinth.'),
  });

  const installMutation = useMutation({
    mutationFn: (projectId: string) => {
      setInstallingId(projectId);
      return appsApi.installModrinthMod({
        projectId,
        gameVersion: gameVersion.trim() || undefined,
        loader: loader.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      toast.success(
        `Mod "${res.projectTitle}" (${res.fileName}, ${formatBytes(res.sizeBytes)}) instalado${res.sha512Verified ? ' com SHA-512 verificado' : ''}! Reinicie o servidor para carregar.`,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftMods });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao instalar mod do Modrinth.'),
    onSettled: () => setInstallingId(null),
  });

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    searchMutation.mutate();
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <PackagePlus className="h-4 w-4 text-primary" />
          Instalar Mods via Modrinth (Download Direto &amp; SHA-512)
        </CardTitle>
        <CardDescription className="text-xs">
          Pesquise no catálogo oficial do Modrinth filtrado pela versão e loader do servidor e instale o <code>.jar</code> diretamente em <code>mods/</code> com verificação criptográfica SHA-512.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSearch} className="grid gap-2 sm:grid-cols-12">
          <div className="relative sm:col-span-5">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar mod (ex: Lithium, JEI, FerriteCore, Simple Voice Chat)..."
              className="h-9 pl-8 text-xs"
            />
          </div>
          <Input
            value={gameVersion}
            onChange={(e) => setGameVersion(e.target.value)}
            placeholder="Versão MC (ex: 1.20.1)"
            aria-label="Versão do Minecraft"
            className="h-9 font-mono text-xs sm:col-span-2"
          />
          <select
            value={loader}
            onChange={(e) => setLoader(e.target.value)}
            aria-label="Loader de Mods"
            className="h-9 rounded-md border border-input bg-background px-2 font-mono text-xs sm:col-span-3"
          >
            <option value="">Qualquer loader</option>
            <option value="forge">Forge</option>
            <option value="neoforge">NeoForge</option>
            <option value="fabric">Fabric</option>
            <option value="quilt">Quilt</option>
            <option value="paper">Paper</option>
          </select>
          <Button
            type="submit"
            size="sm"
            className="h-9 sm:col-span-2"
            disabled={searchMutation.isPending}
          >
            {searchMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            Buscar
          </Button>
        </form>

        {results && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>
                {results.hits.length} resultado(s) exibidos de {results.totalHits.toLocaleString('pt-BR')}
              </span>
              <span className="flex items-center gap-1 font-mono">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                Download exclusivo de cdn.modrinth.com + SHA-512
              </span>
            </div>

            {results.hits.length === 0 ? (
              <p className="rounded-lg border py-8 text-center text-xs text-muted-foreground">
                Nenhum mod encontrado para essa combinação de busca, versão e loader.
              </p>
            ) : (
              <div className="divide-y rounded-lg border">
                {results.hits.map((hit) => {
                  const busy = installingId === hit.projectId;
                  return (
                    <div
                      key={hit.projectId}
                      className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-xs">{hit.title}</span>
                          <span className="text-[11px] text-muted-foreground">por {hit.author}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {formatDownloads(hit.downloads)} downloads
                          </Badge>
                          {hit.serverSide && hit.serverSide !== 'unknown' && (
                            <Badge
                              variant={
                                hit.serverSide === 'unsupported' ? 'destructive' : 'secondary'
                              }
                              className="text-[10px]"
                            >
                              server: {hit.serverSide}
                            </Badge>
                          )}
                        </div>
                        <p className="line-clamp-2 text-xs text-muted-foreground">{hit.description}</p>
                      </div>

                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 shrink-0 text-xs"
                        disabled={installMutation.isPending || hit.serverSide === 'unsupported'}
                        onClick={() => installMutation.mutate(hit.projectId)}
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        {busy ? 'Instalando...' : 'Instalar (PIN)'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
