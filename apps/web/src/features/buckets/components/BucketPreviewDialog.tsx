import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { BucketObjectItem, BucketPresignResponse } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { useSudo } from '@/app/providers/SudoProvider';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { bucketsApi } from '../api/buckets.api';

interface Props {
  connectionId: string;
  object: BucketObjectItem | null;
  onClose: () => void;
}

const EXPIRY_OPTIONS = [
  { label: '15 min', seconds: 900 },
  { label: '1 hora', seconds: 3600 },
  { label: '6 horas', seconds: 21600 },
  { label: '24 horas', seconds: 86400 },
];

export function BucketPreviewDialog({ connectionId, object, onClose }: Props) {
  const { requestSudo } = useSudo();
  const { data: session } = useAuthSession();
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [expiresIn, setExpiresIn] = useState(900);
  const [presigned, setPresigned] = useState<BucketPresignResponse | null>(null);

  const headQuery = useQuery({
    queryKey: object
      ? queryKeys.buckets.head(connectionId, object.key)
      : ['buckets', 'head', 'none'],
    queryFn: () => bucketsApi.headObject(connectionId, object!.key),
    enabled: Boolean(object),
  });

  const presignMutation = useMutation({
    mutationFn: () => bucketsApi.presignObject(connectionId, object!.key, expiresIn),
    onSuccess: (res) => {
      setPresigned(res);
      toast.success('Link temporário assinado gerado!');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao gerar link temporário.');
    },
  });

  useEffect(() => {
    setPresigned(null);
    setTextContent(null);
    setTextError(null);
    if (!object || object.previewKind !== 'text') return;

    let cancelled = false;
    setTextLoading(true);

    const loadPreview = async (allowSudoRetry: boolean): Promise<void> => {
      const res = await fetch(bucketsApi.previewUrl(connectionId, object.key), {
        credentials: 'include',
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        if (res.status === 403 && payload?.code === 'SUDO_REQUIRED' && allowSudoRetry) {
          const unlocked = await requestSudo();
          if (cancelled) return;
          if (unlocked) {
            await loadPreview(false);
            return;
          }
        }
        throw new Error(payload?.message || `Erro HTTP ${res.status}`);
      }
      const raw = await res.text();
      if (cancelled) return;
      if (object.extension === 'json') {
        try {
          setTextContent(JSON.stringify(JSON.parse(raw), null, 2));
          return;
        } catch {
          // mantém texto bruto se não for JSON estrito
        }
      }
      setTextContent(raw);
    };

    void loadPreview(true)
      .catch((err) => {
        if (!cancelled) setTextError(err instanceof Error ? err.message : 'Falha ao carregar texto.');
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [connectionId, object, previewNonce, requestSudo]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível copiar para a área de transferência.');
    }
  };

  const previewUrl = object ? bucketsApi.previewUrl(connectionId, object.key) : '';
  const downloadUrl = object ? bucketsApi.downloadUrl(connectionId, object.key) : '';
  const meta = headQuery.data;

  return (
    <Dialog open={Boolean(object)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-all font-mono text-sm">{object?.name}</DialogTitle>
          <DialogDescription className="break-all font-mono text-xs">{object?.key}</DialogDescription>
        </DialogHeader>

        {object && (
          <div className="space-y-4">
            {/* Área de Preview Visual */}
            {object.previewKind === 'image' && (
              <div className="flex max-h-[420px] items-center justify-center overflow-hidden rounded-lg border bg-muted/30 p-3">
                <img
                  src={previewUrl}
                  alt={object.name}
                  className="max-h-[390px] max-w-full rounded object-contain"
                />
              </div>
            )}

            {object.previewKind === 'pdf' && (
              <div className="overflow-hidden rounded-lg border bg-muted/20">
                <iframe
                  title={object.name}
                  src={previewUrl}
                  className="h-[420px] w-full bg-white"
                />
              </div>
            )}

            {object.previewKind === 'video' && (
              <div className="overflow-hidden rounded-lg border bg-black">
                <video controls src={previewUrl} className="max-h-[400px] w-full" />
              </div>
            )}

            {object.previewKind === 'audio' && (
              <div className="rounded-lg border bg-muted/20 p-4">
                <audio controls src={previewUrl} className="w-full" />
              </div>
            )}

            {object.previewKind === 'text' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <FileText className="h-3.5 w-3.5" /> Pré-visualização de conteúdo
                  </span>
                  {textContent !== null && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => void copy(textContent, 'Conteúdo')}
                    >
                      <Copy className="h-3 w-3" /> Copiar texto
                    </Button>
                  )}
                </div>
                {textLoading ? (
                  <Skeleton className="h-44 w-full" />
                ) : textError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
                    <span>{textError}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => setPreviewNonce((n) => n + 1)}
                    >
                      Tentar novamente
                    </Button>
                  </div>
                ) : (
                  <pre className="max-h-[340px] overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed">
                    {textContent}
                  </pre>
                )}
              </div>
            )}

            {/* Metadados HeadObject */}
            <div className="space-y-2 rounded-lg border bg-card/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">Metadados do Objeto</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => void copy(object.key, 'Chave S3')}
                >
                  <Copy className="h-3 w-3" /> Copiar Chave
                </Button>
              </div>
              {headQuery.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Tamanho:</span>{' '}
                    <span className="font-mono font-medium">
                      {formatBytes(meta?.sizeBytes ?? object.sizeBytes)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Content-Type:</span>{' '}
                    <span className="font-mono">{meta?.contentType ?? '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">ETag:</span>{' '}
                    <span className="break-all font-mono">{meta?.etag ?? object.etag ?? '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Modificado:</span>{' '}
                    <span className="font-mono">
                      {object.lastModified
                        ? formatDateTime(object.lastModified)
                        : meta?.lastModified
                          ? formatDateTime(meta.lastModified)
                          : '—'}
                    </span>
                  </div>
                </div>
              )}

              {meta?.publicUrl && (
                <div className="mt-2 flex flex-col gap-1.5 border-t pt-2 sm:flex-row sm:items-center">
                  <Badge variant="success">URL Pública</Badge>
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{meta.publicUrl}</code>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => void copy(meta.publicUrl!, 'URL pública')}
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" asChild>
                      <a href={meta.publicUrl} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </Button>
                  </div>
                </div>
              )}

              {meta && Object.keys(meta.customMetadata).length > 0 && (
                <div className="mt-2 space-y-1 border-t pt-2">
                  <div className="text-[11px] font-medium text-muted-foreground">Metadados Custom (x-amz-meta)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(meta.customMetadata).map(([k, v]) => (
                      <Badge key={k} variant="outline" className="font-mono text-[11px]">
                        {k}={v}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Gerador de Link Temporário Assinado (Presigned URL) */}
            <div className="space-y-2 rounded-lg border bg-card/60 p-3 text-xs">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-semibold">Link Temporário Assinado (Presigned URL)</div>
                  <div className="text-[11px] text-muted-foreground">
                    Permite baixar direto do endpoint S3/Garage sem expor a Secret Key.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={expiresIn}
                    onChange={(e) => setExpiresIn(Number(e.target.value))}
                    className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
                    aria-label="Validade do link temporário"
                  >
                    {EXPIRY_OPTIONS.map((opt) => (
                      <option key={opt.seconds} value={opt.seconds}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={presignMutation.isPending}
                    onClick={() => presignMutation.mutate()}
                  >
                    {presignMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    Gerar Link (PIN)
                  </Button>
                </div>
              </div>

              {presigned && (
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                  <Input readOnly value={presigned.url} className="h-8 font-mono text-[11px]" />
                  <div className="flex shrink-0 gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => void copy(presigned.url, 'Link assinado')}
                    >
                      <Copy className="h-3.5 w-3.5" /> Copiar
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 px-2 text-xs" asChild>
                      <a href={presigned.url} target="_blank" rel="noreferrer" aria-label="Abrir link assinado">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          {object && object.previewKind !== 'none' && (
            <Button size="sm" variant="outline" asChild>
              <a href={previewUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Abrir em nova aba
              </a>
            </Button>
          )}
          {object && (
            <Button
              size="sm"
              onClick={async () => {
                if (!isSudoValid(session)) {
                  const ok = await requestSudo();
                  if (!ok) return;
                }
                try {
                  await apiClient.downloadFile(downloadUrl, object.name || 'download');
                } catch (err) {
                  toast.error(err instanceof ApiClientError ? err.message : 'Falha ao baixar arquivo.');
                }
              }}
            >
              <Download className="h-3.5 w-3.5" /> Baixar Arquivo (PIN)
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
