import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Eye,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BucketConnectionPublic,
  BucketObjectItem,
  BucketProvider,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { bucketsApi } from '../api/buckets.api';
import { BucketConnectionDialog } from '../components/BucketConnectionDialog';
import { BucketPreviewDialog } from '../components/BucketPreviewDialog';
import { StorageServersPanel } from '../components/StorageServersPanel';

const PROVIDER_LABELS: Record<BucketProvider, string> = {
  garage: 'Garage',
  minio: 'MinIO',
  r2: 'R2',
  s3: 'AWS S3',
  b2: 'B2',
  custom: 'S3',
};

type SortKey = 'name' | 'date' | 'size';

function ObjectTypeIcon({ kind }: { kind: BucketObjectItem['previewKind'] }) {
  switch (kind) {
    case 'image':
      return <FileImage className="h-4 w-4 shrink-0 text-sky-500" />;
    case 'pdf':
      return <FileText className="h-4 w-4 shrink-0 text-rose-500" />;
    case 'text':
      return <FileCode2 className="h-4 w-4 shrink-0 text-emerald-500" />;
    case 'video':
      return <FileVideo className="h-4 w-4 shrink-0 text-violet-500" />;
    case 'audio':
      return <FileAudio className="h-4 w-4 shrink-0 text-amber-500" />;
    default:
      return <File className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
}

export function BucketsPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { requestSudo } = useSudo();
  const { data: session } = useAuthSession();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreSeqRef = useRef(0);

  const [tab, setTab] = useState<'servers' | 'files'>('servers');
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);
  const [prefix, setPrefix] = useState('');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('name');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [extraObjects, setExtraObjects] = useState<BucketObjectItem[]>([]);
  const [extraFolders, setExtraFolders] = useState<Array<{ prefix: string; name: string }>>([]);
  const [extraNextToken, setExtraNextToken] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  // Modais
  const [connDialogOpen, setConnDialogOpen] = useState(false);
  const [editingConn, setEditingConn] = useState<BucketConnectionPublic | null>(null);
  const [previewObject, setPreviewObject] = useState<BucketObjectItem | null>(null);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<BucketObjectItem | null>(null);
  const [renameDestKey, setRenameDestKey] = useState('');

  // Upload state + Drag & Drop
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const connectionsQuery = useQuery({
    queryKey: queryKeys.buckets.connections,
    queryFn: bucketsApi.listConnections,
    staleTime: 15_000,
  });

  const connections = connectionsQuery.data ?? [];

  // Seleciona automaticamente a primeira conexão cadastrada
  useEffect(() => {
    if (!connections.length) {
      if (selectedConnId !== null) setSelectedConnId(null);
      return;
    }
    if (!selectedConnId || !connections.some((c) => c.id === selectedConnId)) {
      setSelectedConnId(connections[0]!.id);
      setPrefix('');
      setSelectedKeys(new Set());
      loadMoreSeqRef.current += 1;
      setExtraObjects([]);
      setExtraFolders([]);
      setExtraNextToken(undefined);
    }
  }, [connections, selectedConnId]);

  const activeConn = useMemo(
    () => connections.find((c) => c.id === selectedConnId) ?? null,
    [connections, selectedConnId],
  );

  const objectsQuery = useQuery({
    queryKey: selectedConnId
      ? queryKeys.buckets.objects(selectedConnId, prefix)
      : ['buckets', 'objects', 'none'],
    queryFn: () => bucketsApi.listObjects(selectedConnId!, { prefix: prefix || undefined }),
    enabled: Boolean(selectedConnId),
    staleTime: 5_000,
  });

  // Limpa seleção e páginas extras quando troca de pasta ou conexão
  useEffect(() => {
    setSelectedKeys(new Set());
    loadMoreSeqRef.current += 1;
    setExtraObjects([]);
    setExtraFolders([]);
    setExtraNextToken(undefined);
    setLoadingMore(false);
  }, [selectedConnId, prefix]);

  const refreshObjects = () => {
    if (!selectedConnId) return;
    loadMoreSeqRef.current += 1;
    setExtraObjects([]);
    setExtraFolders([]);
    setExtraNextToken(undefined);
    void qc.invalidateQueries({ queryKey: queryKeys.buckets.objects(selectedConnId, prefix) });
  };

  const deleteConnMutation = useMutation({
    mutationFn: (id: string) => bucketsApi.deleteConnection(id),
    onSuccess: () => {
      toast.success('Conexão de bucket removida.');
      void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover conexão.'),
  });

  const mkdirMutation = useMutation({
    mutationFn: () => {
      const clean = newFolderName.trim().replace(/^\/+|\/+$/g, '');
      const fullPrefix = prefix ? `${prefix}${clean}/` : `${clean}/`;
      return bucketsApi.createFolder(selectedConnId!, fullPrefix);
    },
    onSuccess: (res) => {
      toast.success(`Pasta "${res.prefix}" criada.`);
      setMkdirOpen(false);
      setNewFolderName('');
      refreshObjects();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar pasta.'),
  });

  const renameMutation = useMutation({
    mutationFn: () =>
      bucketsApi.renameObject(selectedConnId!, renameTarget!.key, renameDestKey.trim()),
    onSuccess: (res) => {
      toast.success(`Objeto movido para "${res.toKey}".`);
      setRenameTarget(null);
      setRenameDestKey('');
      refreshObjects();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao renomear/mover objeto.'),
  });

  const deleteObjMutation = useMutation({
    mutationFn: (key: string) => bucketsApi.deleteObject(selectedConnId!, key),
    onSuccess: (_, key) => {
      toast.success(`Objeto "${key.split('/').pop()}" excluído.`);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      refreshObjects();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir objeto.'),
  });

  const deleteBatchMutation = useMutation({
    mutationFn: (keys: string[]) => bucketsApi.deleteBatch(selectedConnId!, keys),
    onSuccess: (res) => {
      if (res.errors.length === 0) {
        toast.success(`${res.deleted} objeto(s) excluído(s) com sucesso.`);
      } else {
        toast.warning(`${res.deleted} excluído(s), ${res.errors.length} falha(s).`);
      }
      setSelectedKeys(new Set());
      refreshObjects();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro na exclusão em lote.'),
  });

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!selectedConnId || !activeConn) return;
    if (activeConn.readOnly) {
      toast.error('Esta conexão está em modo Somente Leitura.');
      return;
    }
    const list = Array.from(files);
    if (!list.length) return;

    let okCount = 0;
    for (const file of list) {
      setUploadingName(file.name);
      setUploadPercent(0);
      try {
        await bucketsApi.uploadFile(selectedConnId, prefix, file, (pct) => setUploadPercent(pct));
        okCount += 1;
      } catch (err) {
        toast.error(
          `${file.name}: ${err instanceof ApiClientError ? err.message : 'falha no upload.'}`,
        );
      }
    }
    setUploadingName(null);
    setUploadPercent(0);
    if (okCount > 0) {
      toast.success(`${okCount} arquivo(s) enviado(s) para o bucket.`);
      refreshObjects();
    }
  };

  const handleDownloadObject = async (obj: BucketObjectItem) => {
    if (!selectedConnId) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    try {
      await apiClient.downloadFile(bucketsApi.downloadUrl(selectedConnId, obj.key), obj.name || 'download');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha de rede ao baixar objeto do bucket.');
    }
  };

  const handleLoadMoreS3 = async () => {
    const token =
      extraNextToken !== undefined ? extraNextToken : objectsQuery.data?.nextContinuationToken;
    if (!selectedConnId || !token) return;
    const seq = ++loadMoreSeqRef.current;
    const targetConn = selectedConnId;
    const targetPrefix = prefix;
    setLoadingMore(true);
    try {
      const page = await bucketsApi.listObjects(targetConn, {
        prefix: targetPrefix || undefined,
        continuationToken: token,
      });
      if (loadMoreSeqRef.current !== seq) return;
      setExtraObjects((prev) => {
        const seen = new Set([
          ...(objectsQuery.data?.objects.map((o) => o.key) ?? []),
          ...prev.map((o) => o.key),
        ]);
        const fresh = page.objects.filter((o) => !seen.has(o.key));
        return [...prev, ...fresh];
      });
      if (page.folders?.length) {
        setExtraFolders((prev) => {
          const seen = new Set([
            ...(objectsQuery.data?.folders.map((f) => f.prefix) ?? []),
            ...prev.map((f) => f.prefix),
          ]);
          const fresh = page.folders.filter((f) => !seen.has(f.prefix));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
      }
      setExtraNextToken(page.isTruncated && page.nextContinuationToken ? page.nextContinuationToken : null);
    } catch (err) {
      if (loadMoreSeqRef.current === seq) {
        toast.error(err instanceof ApiClientError ? err.message : 'Erro ao carregar mais objetos.');
      }
    } finally {
      if (loadMoreSeqRef.current === seq) {
        setLoadingMore(false);
      }
    }
  };

  const folders = useMemo(() => {
    const base = objectsQuery.data?.folders ?? [];
    if (!extraFolders.length) return base;
    return [...base, ...extraFolders];
  }, [objectsQuery.data?.folders, extraFolders]);

  const allObjects = useMemo(() => {
    const base = objectsQuery.data?.objects ?? [];
    if (!extraObjects.length) return base;
    return [...base, ...extraObjects];
  }, [objectsQuery.data?.objects, extraObjects]);

  const hasMoreS3 = Boolean(
    extraNextToken !== undefined
      ? extraNextToken
      : objectsQuery.data?.isTruncated && objectsQuery.data?.nextContinuationToken,
  );

  const filteredFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, search]);

  const filteredObjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? allObjects.filter(
          (o) =>
            o.name.toLowerCase().includes(q) ||
            o.key.toLowerCase().includes(q),
        )
      : [...allObjects];

    list.sort((a, b) => {
      if (sortBy === 'size') return b.sizeBytes - a.sizeBytes;
      if (sortBy === 'date') return (b.lastModified ?? '').localeCompare(a.lastModified ?? '');
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [allObjects, search, sortBy]);

  const totalLoadedBytes = useMemo(
    () => allObjects.reduce((acc, o) => acc + o.sizeBytes, 0),
    [allObjects],
  );

  const pagination = usePagination(filteredObjects, {
    defaultPageSize: 25,
    resetKey: `${selectedConnId ?? ''}|${prefix}|${search}|${sortBy}`,
  });

  const breadcrumbs = useMemo(() => {
    if (!prefix) return [];
    const parts = prefix.replace(/\/+$/, '').split('/').filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      prefix: `${parts.slice(0, idx + 1).join('/')}/`,
    }));
  }, [prefix]);

  const goParent = () => {
    if (!prefix) return;
    const parts = prefix.replace(/\/+$/, '').split('/').filter(Boolean);
    parts.pop();
    setPrefix(parts.length ? `${parts.join('/')}/` : '');
  };

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allPageSelected =
    pagination.pageItems.length > 0 &&
    pagination.pageItems.every((o) => selectedKeys.has(o.key));

  const toggleSelectPage = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pagination.pageItems.forEach((o) => next.delete(o.key));
      } else {
        pagination.pageItems.forEach((o) => next.add(o.key));
      }
      return next;
    });
  };

  const copyKey = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      toast.success('Chave do objeto copiada.');
    } catch {
      toast.error('Falha ao copiar chave.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Buckets S3 & Object Storage"
        description={
          tab === 'servers'
            ? 'Administração nativa de servidores Garage, MinIO, Cloudflare R2, AWS S3 e Backblaze B2.'
            : 'Navegue por pastas, visualize imagens/PDFs, suba e baixe objetos dos buckets conectados.'
        }
        actions={
          tab === 'files' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setEditingConn(null);
                  setConnDialogOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Nova Conexão (PIN)
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Atualizar conexões"
                onClick={() => {
                  void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
                  refreshObjects();
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          )
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'servers' | 'files')}>
        <TabsList>
          <TabsTrigger value="servers">Servidores</TabsTrigger>
          <TabsTrigger value="files">Arquivos</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'servers' ? (
        <StorageServersPanel
          onOpenFiles={(id) => {
            setSelectedConnId(id);
            setPrefix('');
            setSearch('');
            setTab('files');
          }}
        />
      ) : connectionsQuery.isError ? (
        <QueryErrorCard
          error={connectionsQuery.error}
          title="Erro ao carregar conexões de buckets"
          onRetry={() => void connectionsQuery.refetch()}
          isRetrying={connectionsQuery.isFetching}
        />
      ) : connectionsQuery.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : connections.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border bg-muted/40">
              <Cloud className="h-6 w-6 text-primary" />
            </div>
            <div className="max-w-md space-y-1">
              <h3 className="text-sm font-semibold">Nenhum bucket S3 conectado ainda</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Cadastre o endpoint, porta, SSL, bucket, Access Key e Secret Key do seu{' '}
                <strong className="text-foreground">Garage</strong>, MinIO, Cloudflare R2 ou AWS S3 para
                navegar por pastas, visualizar imagens/PDFs, subir e baixar arquivos com segurança.
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setEditingConn(null);
                setConnDialogOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Conectar Primeiro Bucket (PIN)
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-12">
          {/* Sidebar de Conexões Salvas */}
          <Card className="lg:col-span-3">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-4 w-4 text-primary" /> Conexões ({connections.length})
                </span>
              </CardTitle>
              <CardDescription className="text-xs">
                Credenciais salvas no cofre AES-256-GCM.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {connections.map((conn) => {
                const isSelected = conn.id === selectedConnId;
                return (
                  <div
                    key={conn.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (selectedConnId !== conn.id) {
                        setSelectedConnId(conn.id);
                        setPrefix('');
                        setSearch('');
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedConnId(conn.id);
                        setPrefix('');
                      }
                    }}
                    className={cn(
                      'cursor-pointer rounded-lg border p-2.5 transition-colors',
                      isSelected
                        ? 'border-primary/60 bg-primary/10'
                        : 'hover:border-primary/30 hover:bg-muted/40',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{conn.name}</div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                          {conn.bucket}
                        </div>
                      </div>
                      <Badge variant={isSelected ? 'default' : 'secondary'} className="text-[10px]">
                        {PROVIDER_LABELS[conn.provider]}
                      </Badge>
                    </div>

                    <div className="mt-1.5 truncate font-mono text-[10px] text-muted-foreground">
                      {conn.resolvedEndpointUrl}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap gap-1">
                        {conn.readOnly && (
                          <Badge variant="outline" className="gap-1 text-[10px]">
                            <Lock className="h-2.5 w-2.5" /> Leitura
                          </Badge>
                        )}
                        {!conn.useSsl && (
                          <Badge variant="warning" className="text-[10px]">
                            HTTP
                          </Badge>
                        )}
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6"
                          title="Editar conexão (PIN)"
                          onClick={() => {
                            setEditingConn(conn);
                            setConnDialogOpen(true);
                          }}
                        >
                          <Settings2 className="h-3 w-3" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6 text-rose-500"
                          title="Remover conexão (PIN)"
                          disabled={deleteConnMutation.isPending}
                          onClick={async () => {
                            if (
                              await confirm(
                                `Remover a conexão "${conn.name}" do painel? Os arquivos no bucket remoto NÃO serão apagados.`,
                              )
                            ) {
                              deleteConnMutation.mutate(conn.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Explorador do Bucket Selecionado */}
          <Card
            className={cn(
              'lg:col-span-9 transition-colors',
              isDragging && 'border-primary ring-2 ring-primary/30',
            )}
            onDragOver={(e) => {
              if (!activeConn || activeConn.readOnly) return;
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (!activeConn || activeConn.readOnly) return;
              if (e.dataTransfer.files?.length) {
                void handleUploadFiles(e.dataTransfer.files);
              }
            }}
          >
            <CardHeader className="space-y-3 pb-3">
              {/* Cabeçalho do Bucket + Ações */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="truncate text-base">{activeConn?.name}</CardTitle>
                    {activeConn && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {activeConn.bucket}
                      </Badge>
                    )}
                    {activeConn?.readOnly && (
                      <Badge variant="warning" className="gap-1 text-[11px]">
                        <Lock className="h-3 w-3" /> Somente Leitura
                      </Badge>
                    )}
                  </div>
                  {activeConn && (
                    <CardDescription className="mt-0.5 break-words font-mono text-[11px]">
                      <span className="break-all">{activeConn.resolvedEndpointUrl}</span> · região{' '}
                      {activeConn.region} · key {activeConn.accessKeyIdPreview}
                    </CardDescription>
                  )}
                </div>

                {activeConn && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {!activeConn.readOnly && (
                      <>
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) {
                              void handleUploadFiles(e.target.files);
                              e.target.value = '';
                            }
                          }}
                        />
                        <Button
                          size="sm"
                          disabled={Boolean(uploadingName)}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {uploadingName ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          Upload (PIN)
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setNewFolderName('');
                            setMkdirOpen(true);
                          }}
                        >
                          <FolderPlus className="h-3.5 w-3.5" /> Nova Pasta
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label="Atualizar listagem do bucket"
                      onClick={refreshObjects}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>

              {/* Barra de Progresso de Upload */}
              {uploadingName && (
                <div className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono">Enviando {uploadingName}...</span>
                    <span className="shrink-0 font-mono font-semibold">{uploadPercent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${uploadPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Breadcrumbs */}
              <div className="flex flex-wrap items-center gap-1 rounded-md border bg-muted/30 px-2.5 py-1.5 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => setPrefix('')}
                  className={cn(
                    'flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-muted',
                    !prefix && 'font-semibold text-foreground',
                  )}
                >
                  <Home className="h-3.5 w-3.5" /> Raiz
                </button>
                {breadcrumbs.map((bc) => (
                  <div key={bc.prefix} className="flex items-center gap-1">
                    <ChevronRight className="h-3 w-3 text-muted-foreground" />
                    <button
                      type="button"
                      onClick={() => setPrefix(bc.prefix)}
                      className={cn(
                        'max-w-[180px] truncate rounded px-1.5 py-0.5 hover:bg-muted',
                        bc.prefix === prefix && 'font-semibold text-foreground',
                      )}
                    >
                      {bc.label}
                    </button>
                  </div>
                ))}
                {prefix && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-6 px-2 text-[11px]"
                    onClick={goParent}
                  >
                    <ArrowLeft className="h-3 w-3" /> Voltar
                  </Button>
                )}
              </div>

              {/* Busca, Ordenação e Resumo */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filtrar pastas ou arquivos..."
                      className="h-8 pl-8 font-mono text-xs"
                    />
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                    aria-label="Ordenar objetos"
                  >
                    <option value="name">Ordenar: Nome</option>
                    <option value="date">Ordenar: Mais recente</option>
                    <option value="size">Ordenar: Maior tamanho</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                  <span>
                    {folders.length} pasta(s) · {allObjects.length} objeto(s) ·{' '}
                    {formatBytes(totalLoadedBytes)}
                  </span>
                </div>
              </div>

              {/* Barra de Seleção em Lote */}
              {selectedKeys.size > 0 && activeConn && !activeConn.readOnly && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs">
                  <span className="font-medium">
                    {selectedKeys.size} objeto(s) selecionado(s)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => setSelectedKeys(new Set())}
                    >
                      Limpar seleção
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-7 px-2.5 text-xs"
                      disabled={deleteBatchMutation.isPending}
                      onClick={async () => {
                        const list = Array.from(selectedKeys);
                        if (
                          await confirm(
                            `Excluir permanentemente ${list.length} objeto(s) do bucket "${activeConn.bucket}"? Esta ação não pode ser desfeita.`,
                          )
                        ) {
                          deleteBatchMutation.mutate(list);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Excluir Selecionados (PIN)
                    </Button>
                  </div>
                </div>
              )}
            </CardHeader>

            <CardContent className="space-y-3">
              {objectsQuery.isError ? (
                <QueryErrorCard
                  error={objectsQuery.error}
                  title="Erro ao listar objetos do bucket"
                  onRetry={() => void objectsQuery.refetch()}
                  isRetrying={objectsQuery.isFetching}
                />
              ) : objectsQuery.isLoading ? (
                <Skeleton className="h-64 w-full" />
              ) : filteredFolders.length === 0 && filteredObjects.length === 0 ? (
                <div className="rounded-lg border border-dashed py-12 text-center text-xs text-muted-foreground">
                  {search
                    ? 'Nenhuma pasta ou arquivo encontrado para o filtro informado.'
                    : activeConn?.readOnly
                      ? 'Esta pasta está vazia.'
                      : 'Esta pasta está vazia. Arraste arquivos aqui ou clique em Upload (PIN).'}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b bg-muted/40 text-[11px] uppercase text-muted-foreground">
                        <tr>
                          {!activeConn?.readOnly && (
                            <th className="w-8 px-2.5 py-2">
                              <input
                                type="checkbox"
                                checked={allPageSelected}
                                onChange={toggleSelectPage}
                                aria-label="Selecionar página atual"
                                className="h-3.5 w-3.5 accent-primary"
                              />
                            </th>
                          )}
                          <th className="px-3 py-2">Nome</th>
                          <th className="px-3 py-2 text-right">Tamanho</th>
                          <th className="hidden px-3 py-2 md:table-cell">Modificado</th>
                          <th className="px-3 py-2 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {/* Pastas (sempre no topo na página 1) */}
                        {pagination.page === 1 &&
                          filteredFolders.map((folder) => (
                            <tr
                              key={folder.prefix}
                              onClick={() => setPrefix(folder.prefix)}
                              className="cursor-pointer transition-colors hover:bg-muted/40"
                            >
                              {!activeConn?.readOnly && <td className="px-2.5 py-2" />}
                              <td className="px-3 py-2 font-mono font-medium">
                                <div className="flex items-center gap-2">
                                  <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                                  <span className="truncate">{folder.name}/</span>
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                                —
                              </td>
                              <td className="hidden px-3 py-2 font-mono text-muted-foreground md:table-cell">
                                Pasta
                              </td>
                              <td className="px-3 py-2 text-right">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPrefix(folder.prefix);
                                  }}
                                >
                                  Abrir
                                </Button>
                              </td>
                            </tr>
                          ))}

                        {/* Objetos */}
                        {pagination.pageItems.map((obj) => (
                          <tr
                            key={obj.key}
                            className="transition-colors hover:bg-muted/30"
                          >
                            {!activeConn?.readOnly && (
                              <td className="px-2.5 py-2">
                                <input
                                  type="checkbox"
                                  checked={selectedKeys.has(obj.key)}
                                  onChange={() => toggleSelect(obj.key)}
                                  aria-label={`Selecionar ${obj.name}`}
                                  className="h-3.5 w-3.5 accent-primary"
                                />
                              </td>
                            )}
                            <td className="max-w-[260px] px-3 py-2 font-mono">
                              <button
                                type="button"
                                onClick={() => setPreviewObject(obj)}
                                className="flex max-w-full items-center gap-2 text-left hover:text-primary hover:underline"
                                title={obj.key}
                              >
                                <ObjectTypeIcon kind={obj.previewKind} />
                                <span className="truncate">{obj.name}</span>
                              </button>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">
                              {formatBytes(obj.sizeBytes)}
                            </td>
                            <td className="hidden whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted-foreground md:table-cell">
                              {obj.lastModified ? formatDateTime(obj.lastModified) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-0.5">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Visualizar & Metadados"
                                  onClick={() => setPreviewObject(obj)}
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Copiar chave"
                                  onClick={() => void copyKey(obj.key)}
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Baixar arquivo (PIN)"
                                  aria-label={`Baixar ${obj.name}`}
                                  onClick={() => void handleDownloadObject(obj)}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                                {!activeConn?.readOnly && (
                                  <>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7"
                                      title="Renomear / Mover (PIN)"
                                      onClick={() => {
                                        setRenameTarget(obj);
                                        setRenameDestKey(obj.key);
                                      }}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-rose-500"
                                      title="Excluir objeto (PIN)"
                                      disabled={deleteObjMutation.isPending}
                                      onClick={async () => {
                                        if (
                                          await confirm(
                                            `Excluir permanentemente "${obj.key}" do bucket "${activeConn?.bucket}"?`,
                                          )
                                        ) {
                                          deleteObjMutation.mutate(obj.key);
                                        }
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {hasMoreS3 && (
                    <div className="flex justify-center">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMoreS3()}
                      >
                        {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Carregar mais objetos do S3
                      </Button>
                    </div>
                  )}

                  <DataTablePagination
                    page={pagination.page}
                    pageSize={pagination.pageSize}
                    total={pagination.total}
                    onPageChange={pagination.setPage}
                    onPageSizeChange={pagination.setPageSize}
                  />
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Dialog: Nova / Editar Conexão */}
      <BucketConnectionDialog
        open={connDialogOpen}
        editing={editingConn}
        onOpenChange={setConnDialogOpen}
        onSaved={(saved) => {
          void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
          void qc.invalidateQueries({ queryKey: ['buckets', 'objects', saved.id] });
          setSelectedConnId(saved.id);
          setPrefix('');
        }}
      />

      {/* Dialog: Preview & Metadados */}
      {selectedConnId && (
        <BucketPreviewDialog
          connectionId={selectedConnId}
          object={previewObject}
          onClose={() => setPreviewObject(null)}
        />
      )}

      {/* Dialog: Nova Pasta */}
      <Dialog open={mkdirOpen} onOpenChange={setMkdirOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Nova Pasta no Bucket</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              Destino: /{prefix || ''}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="nome-da-pasta (ex: comprovantes/2026)"
            className="font-mono text-xs"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newFolderName.trim()) mkdirMutation.mutate();
            }}
          />
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setMkdirOpen(false)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={!newFolderName.trim() || mkdirMutation.isPending}
              onClick={() => mkdirMutation.mutate()}
            >
              Criar Pasta (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Renomear / Mover Objeto */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Renomear / Mover Objeto</DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              Origem: {renameTarget?.key}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Nova chave completa no bucket</label>
            <Input
              value={renameDestKey}
              onChange={(e) => setRenameDestKey(e.target.value)}
              className="font-mono text-xs"
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  renameDestKey.trim() &&
                  renameDestKey.trim() !== renameTarget?.key
                ) {
                  renameMutation.mutate();
                }
              }}
            />
            <p className="text-[11px] text-muted-foreground">
              Executa CopyObject no servidor S3 e remove a chave original somente após confirmação da cópia.
            </p>
          </div>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setRenameTarget(null)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={
                !renameDestKey.trim() ||
                renameDestKey.trim() === renameTarget?.key ||
                renameMutation.isPending
              }
              onClick={() => renameMutation.mutate()}
            >
              Mover / Renomear (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
