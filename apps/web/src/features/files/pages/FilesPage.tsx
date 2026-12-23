import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  GitCompareArrows,
  Image as ImageIcon,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type { FileEntry, FileReadResponse, FileSearchResponse } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { LazyCodeEditor, type CodeEditorLanguage } from '@/components/shared/LazyCodeEditor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { buildSideBySideRows, computeLcsLineDiff } from '@/core/utils/diff';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { filesApi } from '../api/files.api';
import { FileTailDialog } from '../components/FileTailDialog';

const InlineTerminalDrawer = lazy(() =>
  import('../components/InlineTerminalDrawer').then((m) => ({ default: m.InlineTerminalDrawer })),
);

function detectEditorLanguage(fileName: string): CodeEditorLanguage {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.json')) return 'json';
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs')
  ) {
    return 'javascript';
  }
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.py')) return 'python';
  return 'plain';
}

function isArchiveName(name: string): boolean {
  const l = name.toLowerCase();
  return l.endsWith('.tar.gz') || l.endsWith('.tgz') || l.endsWith('.tar') || l.endsWith('.zip');
}

function getMediaPreviewKind(filePath: string | null): 'image' | 'pdf' | null {
  if (!filePath) return null;
  const l = filePath.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|svg|ico)$/.test(l)) return 'image';
  if (l.endsWith('.pdf')) return 'pdf';
  return null;
}

function joinClientPath(dir: string, name: string): string {
  const cleanDir = dir.endsWith('/') ? dir.slice(0, -1) : dir;
  return `${cleanDir}/${name}`.replace(/\/+/g, '/');
}

const CHMOD_ROLES = [
  { label: 'Dono (Owner)', idx: 0 },
  { label: 'Grupo (Group)', idx: 1 },
  { label: 'Outros (Others)', idx: 2 },
] as const;

const CHMOD_BITS = [
  { label: 'Ler (r)', mask: 4 },
  { label: 'Escrever (w)', mask: 2 },
  { label: 'Executar (x)', mask: 1 },
] as const;

const CHMOD_PRESETS = [
  { mode: '0644', label: '0644 Arquivo' },
  { mode: '0755', label: '0755 Pasta/Script' },
  { mode: '0600', label: '0600 Privado (.env/chave)' },
  { mode: '0640', label: '0640 Restrito ao grupo' },
] as const;

function parseChmodTriplet(raw: string): [number, number, number] {
  const digits = raw.trim().replace(/^0+/, '') || '0';
  const padded = digits.slice(-3).padStart(3, '0');
  const parseDigit = (ch: string) => {
    const n = Number.parseInt(ch, 8);
    return Number.isNaN(n) ? 0 : Math.max(0, Math.min(7, n));
  };
  return [parseDigit(padded[0]!), parseDigit(padded[1]!), parseDigit(padded[2]!)];
}

function formatChmodSymbolic([u, g, o]: [number, number, number]): string {
  const fmt = (n: number) => `${n & 4 ? 'r' : '-'}${n & 2 ? 'w' : '-'}${n & 1 ? 'x' : '-'}`;
  return `${fmt(u)}${fmt(g)}${fmt(o)}`;
}

export function FilesPage() {
  const qc = useQueryClient();
  const { theme } = useTheme();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [rootMode, setRootMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<'files' | 'editor'>('files');
  const [currentPath, setCurrentPath] = useState('/');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [loadedFileKey, setLoadedFileKey] = useState<string | null>(null);
  const [originalContent, setOriginalContent] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [showDiffDialog, setShowDiffDialog] = useState(false);
  const [diffMode, setDiffMode] = useState<'unified' | 'side-by-side'>('side-by-side');

  // Terminal acoplado, Tail ao vivo e Seleção em lote
  const [showTerminal, setShowTerminal] = useState(false);
  const [tailFilePath, setTailFilePath] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [batchMoveCopy, setBatchMoveCopy] = useState<'copy' | 'move' | null>(null);
  const [batchDestDir, setBatchDestDir] = useState('/');

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Search state
  const [entryFilter, setEntryFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileSearchResponse | null>(null);

  // Action dialogs
  const [createDialog, setCreateDialog] = useState<'file' | 'folder' | null>(null);
  const [newName, setNewName] = useState('');
  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [chmodTarget, setChmodTarget] = useState<FileEntry | null>(null);
  const [chmodValue, setChmodValue] = useState('0644');

  const mediaKind = getMediaPreviewKind(selectedFile);

  const listQuery = useQuery({
    queryKey: queryKeys.files.list(currentPath, rootMode),
    queryFn: () => filesApi.list(currentPath, rootMode),
  });

  const fileQuery = useQuery({
    queryKey: selectedFile ? queryKeys.files.read(selectedFile, rootMode) : ['files', 'read', 'none'],
    queryFn: () => filesApi.read(selectedFile!, rootMode),
    enabled: Boolean(selectedFile) && !mediaKind,
  });

  useEffect(() => {
    setCheckedPaths(new Set());
    setEntryFilter('');
  }, [currentPath, rootMode]);

  const currentFileKey = selectedFile ? `${rootMode ? 'root' : 'app'}:${selectedFile}` : null;
  const dirtyStateRef = useRef({ loadedKey: null as string | null, isDirty: false });

  useEffect(() => {
    if (!currentFileKey || mediaKind) {
      setLoadedFileKey(null);
      setOriginalContent('');
      setEditorContent('');
      return;
    }
    if (fileQuery.isSuccess && fileQuery.data && !fileQuery.data.isBinary) {
      // Protege alterações locais não salvas contra background refetch ao trocar de aba do navegador
      if (dirtyStateRef.current.loadedKey === currentFileKey && dirtyStateRef.current.isDirty) {
        return;
      }
      setLoadedFileKey(currentFileKey);
      setOriginalContent(fileQuery.data.content);
      setEditorContent(fileQuery.data.content);
    } else if (fileQuery.isError || fileQuery.data?.isBinary) {
      setLoadedFileKey(null);
      setOriginalContent('');
      setEditorContent('');
    }
  }, [currentFileKey, mediaKind, fileQuery.data, fileQuery.isSuccess, fileQuery.isError]);

  const isEditorSynced = Boolean(
    currentFileKey &&
      !mediaKind &&
      loadedFileKey === currentFileKey &&
      fileQuery.isSuccess &&
      !fileQuery.data?.isBinary,
  );
  const isDirty = Boolean(isEditorSynced && editorContent !== originalContent);
  dirtyStateRef.current = { loadedKey: loadedFileKey, isDirty };

  const confirmDiscardIfDirty = async (actionLabel: string): Promise<boolean> => {
    if (!isDirty) return true;
    return confirm({
      title: 'Descartar alterações não salvas?',
      description: `Existem modificações não salvas no editor atual. Deseja descartá-las e ${actionLabel}?`,
      confirmLabel: 'Descartar',
    });
  };

  const selectFileSafely = async (nextPath: string | null) => {
    if (nextPath === selectedFile) {
      if (nextPath) setMobilePane('editor');
      return;
    }
    if (!(await confirmDiscardIfDirty('trocar de arquivo'))) return;
    setShowDiffDialog(false);
    setLoadedFileKey(null);
    setOriginalContent('');
    setEditorContent('');
    setSelectedFile(nextPath);
    if (nextPath) setMobilePane('editor');
  };

  const navigateDirSafely = async (nextDir: string) => {
    if (nextDir === currentPath) return;
    if (!(await confirmDiscardIfDirty('trocar de diretório'))) return;
    setShowDiffDialog(false);
    setCurrentPath(nextDir);
  };

  const invalidateDir = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.files.list(currentPath, rootMode) });
  };

  const writeMutation = useMutation({
    mutationFn: (vars: { path: string; content: string; rootMode: boolean }) =>
      filesApi.write({
        path: vars.path,
        rootMode: vars.rootMode,
        content: vars.content,
      }),
    onSuccess: (res, vars) => {
      qc.setQueryData<FileReadResponse>(queryKeys.files.read(vars.path, vars.rootMode), (prev) =>
        prev
          ? {
              ...prev,
              content: vars.content,
              sizeBytes: res.sizeBytes,
              modifiedAt: new Date().toISOString(),
            }
          : prev,
      );
      if (selectedFile === vars.path && rootMode === vars.rootMode) {
        setOriginalContent(vars.content);
      }
      setShowDiffDialog(false);
      toast.success(`Arquivo salvo (${formatBytes(res.sizeBytes)}).`);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar arquivo.'),
  });

  const canSave = Boolean(
    isEditorSynced && isDirty && !fileQuery.data?.truncated && !writeMutation.isPending,
  );

  const triggerSave = useCallback(() => {
    if (!selectedFile || !canSave) return;
    writeMutation.mutate({ path: selectedFile, content: editorContent, rootMode });
  }, [selectedFile, canSave, editorContent, rootMode, writeMutation]);

  const handleDownload = async (targetPath: string) => {
    if (rootMode && !isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    const baseName = targetPath.split('/').filter(Boolean).pop() || 'download';
    try {
      await apiClient.downloadFile(filesApi.downloadUrl(targetPath, rootMode), baseName);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao baixar arquivo.');
    }
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const target = joinClientPath(currentPath, newName.trim());
      if (createDialog === 'folder') {
        await filesApi.mkdir({ path: target, rootMode });
        return { kind: 'folder' as const, path: target };
      }
      await filesApi.write({ path: target, rootMode, content: '' });
      return { kind: 'file' as const, path: target };
    },
    onSuccess: (res) => {
      toast.success(res.kind === 'folder' ? 'Pasta criada.' : 'Arquivo criado.');
      setCreateDialog(null);
      setNewName('');
      invalidateDir();
      if (res.kind === 'file' && !dirtyStateRef.current.isDirty) setSelectedFile(res.path);
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar item.'),
  });

  const followRename = (fromPath: string, toPath: string) => {
    if (!selectedFile) return;
    const isExact = selectedFile === fromPath;
    const isChild = selectedFile.startsWith(`${fromPath}/`);
    if (!isExact && !isChild) return;

    const nextPath = `${toPath}${selectedFile.slice(fromPath.length)}`;
    const prevKey = `${rootMode ? 'root' : 'app'}:${selectedFile}`;
    const nextKey = `${rootMode ? 'root' : 'app'}:${nextPath}`;
    const cached = qc.getQueryData<FileReadResponse>(queryKeys.files.read(selectedFile, rootMode));
    if (cached) {
      qc.setQueryData(queryKeys.files.read(nextPath, rootMode), { ...cached, path: nextPath });
    }
    if (dirtyStateRef.current.loadedKey === prevKey) {
      dirtyStateRef.current.loadedKey = nextKey;
      setLoadedFileKey(nextKey);
    }
    setSelectedFile(nextPath);
  };

  const renameMutation = useMutation({
    mutationFn: () => {
      const dir = renameTarget!.path.slice(0, renameTarget!.path.lastIndexOf('/')) || '/';
      return filesApi.rename({
        fromPath: renameTarget!.path,
        toPath: joinClientPath(dir, renameValue.trim()),
        rootMode,
      });
    },
    onSuccess: (res) => {
      toast.success(`Renomeado para ${res.toPath}.`);
      if (renameTarget?.path) {
        followRename(renameTarget.path, res.toPath);
      }
      setRenameTarget(null);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao renomear.'),
  });

  const deleteMutation = useMutation({
    mutationFn: (entry: FileEntry) => filesApi.delete({ path: entry.path, rootMode }),
    onSuccess: (_, entry) => {
      toast.success(`${entry.name} excluído.`);
      if (selectedFile === entry.path) setSelectedFile(null);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir.'),
  });

  const batchMutation = useMutation({
    mutationFn: (vars: { action: 'delete' | 'copy' | 'move'; destinationDir?: string }) =>
      filesApi.batch({
        action: vars.action,
        paths: Array.from(checkedPaths),
        destinationDir: vars.destinationDir,
        rootMode,
      }),
    onSuccess: (res, vars) => {
      toast.success(
        `Lote (${res.action}): ${res.processed} item(ns) processado(s)${res.errors.length ? `, ${res.errors.length} erro(s)` : ''}.`,
      );
      if (res.errors.length > 0) {
        toast.error(res.errors[0]);
      }
      if (
        (vars.action === 'delete' || vars.action === 'move') &&
        selectedFile &&
        checkedPaths.has(selectedFile)
      ) {
        setSelectedFile(null);
      }
      setCheckedPaths(new Set());
      setBatchMoveCopy(null);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro na operação em lote.'),
  });

  const chmodMutation = useMutation({
    mutationFn: () =>
      filesApi.chmod({
        path: chmodTarget!.path,
        mode: chmodValue.trim(),
        rootMode,
      }),
    onSuccess: (res) => {
      toast.success(`Permissão alterada para ${res.modeOctal}.`);
      setChmodTarget(null);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar permissão.'),
  });

  const extractMutation = useMutation({
    mutationFn: (entry: FileEntry) =>
      filesApi.extract({
        archivePath: entry.path,
        rootMode,
      }),
    onSuccess: (res) => {
      toast.success(`Extraído ${res.entriesCount} item(ns) em ${res.extractedTo}.`);
      invalidateDir();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao extrair arquivo.'),
  });

  const searchMutation = useMutation({
    mutationFn: () => filesApi.search(currentPath, searchQuery, rootMode),
    onSuccess: (res) => setSearchResults(res),
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro na busca.'),
  });

  const handleToggleRootMode = async (checked: boolean) => {
    if (!(await confirmDiscardIfDirty('alternar o escopo de navegação'))) return;
    if (checked && !isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setRootMode(checked);
    setCurrentPath('/');
    setLoadedFileKey(null);
    setOriginalContent('');
    setEditorContent('');
    setSelectedFile(null);
    setSearchResults(null);
    setShowTerminal(false);
  };

  const handleToggleTerminal = async () => {
    if (!showTerminal && !isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setShowTerminal((v) => !v);
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }

    for (const file of files) {
      setUploadProgress(0);
      try {
        const res = await filesApi.upload(currentPath, rootMode, file, setUploadProgress);
        toast.success(`Upload concluído: ${res.name} (${formatBytes(res.sizeBytes)})`);
      } catch (err) {
        toast.error(err instanceof ApiClientError ? err.message : `Falha no upload de ${file.name}.`);
      }
    }
    setUploadProgress(null);
    invalidateDir();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && selectedFile && !mediaKind) {
        e.preventDefault();
        if (canSave) triggerSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedFile, mediaKind, canSave, triggerSave]);

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean);
    const items: Array<{ label: string; path: string }> = [
      { label: rootMode ? '/' : 'aplicacoes', path: '/' },
    ];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      items.push({ label: part, path: acc });
    }
    return items;
  }, [currentPath, rootMode]);

  const diffLines = useMemo(
    () => (showDiffDialog ? computeLcsLineDiff(originalContent, editorContent) : []),
    [showDiffDialog, originalContent, editorContent],
  );
  const sideBySideRows = useMemo(() => buildSideBySideRows(diffLines), [diffLines]);

  const editorLanguage = useMemo<CodeEditorLanguage>(
    () => (selectedFile ? detectEditorLanguage(selectedFile) : 'plain'),
    [selectedFile],
  );

  const entries = listQuery.data?.entries ?? [];
  const filteredEntries = useMemo(() => {
    const q = entryFilter.trim().toLowerCase();
    return q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  }, [entries, entryFilter]);

  const entriesPagination = usePagination(filteredEntries, {
    defaultPageSize: 50,
    resetKey: `${currentPath}|${rootMode}|${entryFilter}`,
  });

  const allChecked =
    filteredEntries.length > 0 && filteredEntries.every((e) => checkedPaths.has(e.path));

  const toggleCheck = (filePath: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const toggleAllChecked = () => {
    if (allChecked) setCheckedPaths(new Set());
    else setCheckedPaths(new Set(filteredEntries.map((e) => e.path)));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Explorador de Arquivos (Mini-IDE)"
        description="Editor CodeMirror 6 com diff side-by-side, terminal acoplado na pasta, ações em lote, preview de mídia e tail -F ao vivo."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={showTerminal ? 'default' : 'outline'}
              onClick={() => void handleToggleTerminal()}
            >
              <Terminal className="h-3.5 w-3.5" /> {showTerminal ? 'Ocultar Terminal' : 'Terminal Aqui'}
            </Button>
            <label className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs">
              <Switch checked={rootMode} onCheckedChange={(c) => void handleToggleRootMode(c)} />
              <span className="font-mono">{rootMode ? 'Modo Raiz (/)' : 'Escopo /aplicacoes'}</span>
            </label>
            <Button size="sm" variant="outline" onClick={invalidateDir}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {rootMode && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            <strong>Modo Raiz (/) Ativo:</strong> navegação completa no filesystem da VM habilitada via PIN.
            Diretórios críticos do Linux permanecem protegidos contra exclusão pela <code>PathPolicy</code>.
          </span>
        </div>
      )}

      {/* Toolbar: Breadcrumbs + Ações + Busca */}
      <Card>
        <CardContent className="space-y-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
              {listQuery.data?.parentPath && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => void navigateDirSafely(listQuery.data!.parentPath!)}
                  title="Subir um nível"
                  aria-label="Subir um nível"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
              )}
              {breadcrumbs.map((bc, idx) => (
                <span key={bc.path} className="inline-flex items-center">
                  {idx > 0 && <ChevronRight className="mx-0.5 h-3 w-3 text-muted-foreground" />}
                  <button
                    type="button"
                    onClick={() => void navigateDirSafely(bc.path)}
                    className="rounded px-1.5 py-0.5 hover:bg-muted"
                  >
                    {bc.label}
                  </button>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => {
                  setCreateDialog('file');
                  setNewName('');
                }}
              >
                <FilePlus className="h-3.5 w-3.5" /> Arquivo
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => {
                  setCreateDialog('folder');
                  setNewName('');
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" /> Pasta
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" /> Upload
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => void handleDownload(currentPath)}
              >
                <Download className="h-3.5 w-3.5" /> Baixar Pasta (.zip)
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* Barra de Seleção em Lote */}
          {checkedPaths.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
              <span className="font-mono font-semibold">{checkedPaths.size} item(ns) selecionado(s)</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    void filesApi
                      .downloadBatchZip(Array.from(checkedPaths), rootMode)
                      .catch((e) => toast.error(e instanceof Error ? e.message : 'Erro no ZIP.'));
                  }}
                >
                  <Download className="h-3 w-3" /> ZIP
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setBatchDestDir(currentPath);
                    setBatchMoveCopy('copy');
                  }}
                >
                  <Copy className="h-3 w-3" /> Copiar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setBatchDestDir(currentPath);
                    setBatchMoveCopy('move');
                  }}
                >
                  <FolderInput className="h-3 w-3" /> Mover
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2 text-xs"
                  disabled={batchMutation.isPending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Excluir ${checkedPaths.size} item(ns) em lote?`,
                      description: Array.from(checkedPaths).slice(0, 6).join('\n'),
                      confirmLabel: 'Excluir Tudo (PIN)',
                    });
                    if (ok) batchMutation.mutate({ action: 'delete' });
                  }}
                >
                  <Trash2 className="h-3 w-3" /> Excluir (PIN)
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setCheckedPaths(new Set())}>
                  Limpar
                </Button>
              </div>
            </div>
          )}

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (searchQuery.trim().length >= 2) searchMutation.mutate();
            }}
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar conteúdo nos arquivos desta pasta (mín. 2 caracteres)..."
                className="h-8 pl-8 font-mono text-xs"
              />
            </div>
            <Button size="sm" variant="secondary" className="h-8 text-xs" type="submit" disabled={searchMutation.isPending}>
              Buscar
            </Button>
            {searchResults && (
              <Button size="sm" variant="ghost" className="h-8 text-xs" type="button" onClick={() => setSearchResults(null)}>
                Limpar
              </Button>
            )}
          </form>

          {uploadProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[11px] text-muted-foreground">
                <span>Enviando arquivo via streaming...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {searchResults && (
            <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border bg-muted/30 p-2 font-mono text-xs">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  {searchResults.matches.length} ocorrência(s) para &ldquo;{searchResults.query}&rdquo;
                  {searchResults.truncated ? ' (truncado em 200)' : ''}
                </span>
              </div>
              {searchResults.matches.length === 0 ? (
                <p className="py-2 text-muted-foreground">Nenhuma correspondência encontrada.</p>
              ) : (
                searchResults.matches.map((m, idx) => (
                  <button
                    key={`${m.path}-${m.line}-${idx}`}
                    type="button"
                    onClick={() => void selectFileSafely(m.path)}
                    className="flex w-full items-start gap-2 rounded px-2 py-1 text-left hover:bg-muted"
                  >
                    <span className="shrink-0 text-primary">
                      {m.path}:{m.line}
                    </span>
                    <span className="truncate text-muted-foreground">{m.preview}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Mobile Switcher Arquivos | Editor */}
      <div className="flex rounded-lg border bg-muted p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('files')}
          className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
            mobilePane === 'files' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'
          }`}
        >
          Arquivos ({filteredEntries.length})
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('editor')}
          className={`flex-1 truncate rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
            mobilePane === 'editor' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'
          }`}
        >
          Editor {isDirty ? '●' : ''}
        </button>
      </div>

      {/* Split Pane: Lista de Arquivos + Editor / Media Preview */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <Card
          className={`${mobilePane === 'editor' ? 'hidden lg:block' : ''} ${isDragging ? 'ring-2 ring-primary' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void handleUploadFiles(e.dataTransfer.files);
          }}
        >
          <CardHeader className="space-y-2 pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-xs font-mono text-muted-foreground">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={toggleAllChecked}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>
                  {filteredEntries.length === entries.length
                    ? `${entries.length} item(ns)`
                    : `${filteredEntries.length} de ${entries.length} item(ns)`}{' '}
                  · Arraste para upload
                </span>
              </label>
              <span className="truncate">{listQuery.data?.baseDir}</span>
            </CardTitle>
            {entries.length > 0 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={entryFilter}
                  onChange={(e) => setEntryFilter(e.target.value)}
                  placeholder="Filtrar itens nesta pasta..."
                  aria-label="Filtrar arquivos e pastas nesta pasta"
                  className="h-7 pl-8 font-mono text-xs"
                />
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {listQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-72 w-full" />
              </div>
            ) : listQuery.isError ? (
              <div className="p-4">
                <QueryErrorCard
                  error={listQuery.error}
                  title="Erro ao listar diretório"
                  onRetry={() => void listQuery.refetch()}
                  isRetrying={listQuery.isFetching}
                />
              </div>
            ) : !entries.length ? (
              <p className="py-16 text-center text-xs text-muted-foreground">Diretório vazio.</p>
            ) : !filteredEntries.length ? (
              <p className="py-16 text-center text-xs text-muted-foreground">
                Nenhum item corresponde a &ldquo;{entryFilter}&rdquo;.
              </p>
            ) : (
              <>
                <div className="max-h-[560px] divide-y overflow-y-auto font-mono text-xs">
                  {entriesPagination.pageItems.map((entry) => {
                  const isSelected = selectedFile === entry.path;
                  const entryMedia = getMediaPreviewKind(entry.name);
                  return (
                    <div
                      key={entry.path}
                      className={`group flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted/40 ${
                        isSelected ? 'bg-primary/10' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checkedPaths.has(entry.path)}
                        onChange={() => toggleCheck(entry.path)}
                        className="h-3.5 w-3.5 shrink-0 accent-primary"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.isDirectory) {
                            void navigateDirSafely(entry.path);
                          } else {
                            void selectFileSafely(entry.path);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {entry.isDirectory ? (
                          <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                        ) : entryMedia ? (
                          <ImageIcon className="h-4 w-4 shrink-0 text-sky-400" />
                        ) : (
                          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-medium">
                            {entry.name}
                            {entry.isSymlink && (
                              <Badge variant="outline" className="ml-1.5 text-[9px]">
                                symlink
                              </Badge>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {entry.isDirectory ? 'dir' : formatBytes(entry.sizeBytes)} · {entry.modeOctal} ·{' '}
                            {formatDateTime(entry.modifiedAt)}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title="Download streaming"
                          aria-label={`Baixar ${entry.name}`}
                          onClick={() => void handleDownload(entry.path)}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              aria-label={`Mais ações para ${entry.name}`}
                              title="Mais ações"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {!entry.isDirectory && !entryMedia && !isArchiveName(entry.name) && (
                              <DropdownMenuItem onSelect={() => setTailFilePath(entry.path)}>
                                <Activity className="h-3.5 w-3.5 text-emerald-500" /> Tail ao vivo (tail -F)
                              </DropdownMenuItem>
                            )}
                            {!entry.isDirectory && isArchiveName(entry.name) && (
                              <DropdownMenuItem onSelect={() => extractMutation.mutate(entry)}>
                                <Archive className="h-3.5 w-3.5" /> Extrair arquivo (PIN)
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() => {
                                setChmodTarget(entry);
                                setChmodValue(entry.modeOctal);
                              }}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" /> Permissões chmod (PIN)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => {
                                setRenameTarget(entry);
                                setRenameValue(entry.name);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" /> Renomear (PIN)
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-rose-500 focus:text-rose-500"
                              onSelect={() => {
                                void (async () => {
                                  const ok = await confirm({
                                    title: `Excluir "${entry.name}"?`,
                                    description: `Caminho: ${entry.path}\nEsta operação não pode ser desfeita.`,
                                    confirmLabel: 'Excluir (PIN)',
                                  });
                                  if (ok) deleteMutation.mutate(entry);
                                })();
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Excluir (PIN)
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  );
                })}
                </div>
                <div className="px-3 pb-3">
                  <DataTablePagination
                    page={entriesPagination.page}
                    pageSize={entriesPagination.pageSize}
                    total={entriesPagination.total}
                    onPageChange={entriesPagination.setPage}
                    onPageSizeChange={entriesPagination.setPageSize}
                    hideWhenSinglePage
                  />
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Editor CodeMirror 6 / Preview de Mídia */}
        <Card className={`${mobilePane === 'files' ? 'hidden lg:flex' : 'flex'} flex-col overflow-hidden`}>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              {mediaKind ? (
                <ImageIcon className="h-4 w-4 shrink-0 text-sky-400" />
              ) : (
                <FileCode2 className="h-4 w-4 shrink-0 text-primary" />
              )}
              <span className="truncate font-mono text-xs font-semibold">
                {selectedFile ?? 'Selecione um arquivo para editar ou visualizar'}
              </span>
              {isDirty && <Badge variant="warning">Modificado</Badge>}
            </div>
            <div className="flex items-center gap-1.5">
              {selectedFile && !mediaKind && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-emerald-500"
                  onClick={() => setTailFilePath(selectedFile)}
                >
                  <Activity className="h-3 w-3" /> Tail -F
                </Button>
              )}
              {isEditorSynced && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={!isDirty}
                    onClick={() => {
                      if (window.innerWidth < 640) setDiffMode('unified');
                      setShowDiffDialog(true);
                    }}
                  >
                    <GitCompareArrows className="h-3 w-3" /> Diff
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    disabled={!canSave}
                    onClick={triggerSave}
                  >
                    <Save className="h-3 w-3" /> Salvar
                  </Button>
                </>
              )}
            </div>
          </CardHeader>
          <CardContent className="flex-1 p-0">
            {!selectedFile ? (
              <div className="flex h-[540px] flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
                <FileCode2 className="h-8 w-8 opacity-40" />
                <p>Clique em qualquer arquivo de texto, imagem ou PDF à esquerda.</p>
                <p>Suporte nativo a YAML, JSON, JS/TS, Python, Markdown, .env, imagens, PDF e tail -F ao vivo.</p>
              </div>
            ) : mediaKind === 'image' ? (
              <div className="flex h-[540px] flex-col items-center justify-center gap-3 overflow-auto bg-zinc-950/60 p-4">
                <img
                  src={filesApi.previewUrl(selectedFile, rootMode)}
                  alt={selectedFile}
                  className="max-h-[460px] max-w-full rounded-md border object-contain shadow"
                />
                <Button size="sm" variant="outline" onClick={() => void handleDownload(selectedFile)}>
                  <Download className="h-3.5 w-3.5" /> Baixar Imagem
                </Button>
              </div>
            ) : mediaKind === 'pdf' ? (
              <iframe
                title={selectedFile}
                src={filesApi.previewUrl(selectedFile, rootMode)}
                className="h-[540px] w-full border-0"
              />
            ) : fileQuery.isLoading || (!fileQuery.isError && !fileQuery.data?.isBinary && !isEditorSynced) ? (
              <div className="p-4">
                <Skeleton className="h-[500px] w-full" />
              </div>
            ) : fileQuery.isError ? (
              <div className="flex h-[540px] flex-col items-center justify-center gap-2 p-6 text-center text-xs text-rose-500">
                <ShieldAlert className="h-8 w-8 opacity-80" />
                <p>
                  {fileQuery.error instanceof ApiClientError
                    ? fileQuery.error.message
                    : 'Falha ao carregar o conteúdo do arquivo.'}
                </p>
                <Button size="sm" variant="outline" onClick={() => void fileQuery.refetch()}>
                  Tentar novamente
                </Button>
              </div>
            ) : fileQuery.data?.isBinary ? (
              <div className="flex h-[540px] flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground">
                <p>
                  Arquivo binário ({formatBytes(fileQuery.data.sizeBytes)}). Edição de texto desabilitada.
                </p>
                <Button size="sm" onClick={() => void handleDownload(selectedFile)}>
                  <Download className="h-3.5 w-3.5" /> Baixar Arquivo
                </Button>
              </div>
            ) : (
              <div>
                {fileQuery.data?.truncated && (
                  <div className="border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-600 dark:text-amber-300">
                    Arquivo maior que 2 MiB (visualização parcial somente leitura). Use Tail -F ou Download.
                  </div>
                )}
                <LazyCodeEditor
                  value={editorContent}
                  language={editorLanguage}
                  height="540px"
                  themeMode={theme}
                  readOnly={Boolean(fileQuery.data?.truncated)}
                  onChange={(val) => setEditorContent(val)}
                  className="text-xs"
                />
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Terminal Acoplado na Pasta Atual */}
      {showTerminal && (
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <InlineTerminalDrawer
            cwd={currentPath}
            rootMode={rootMode}
            onClose={() => setShowTerminal(false)}
          />
        </Suspense>
      )}

      {/* Tail -F Ao Vivo */}
      <FileTailDialog
        filePath={tailFilePath}
        rootMode={rootMode}
        onClose={() => setTailFilePath(null)}
      />

      {/* Dialog Preview Diff (Unificado & Side-by-Side) */}
      <Dialog open={showDiffDialog} onOpenChange={setShowDiffDialog}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <DialogTitle className="font-mono text-sm">Diff antes de Salvar — {selectedFile}</DialogTitle>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant={diffMode === 'side-by-side' ? 'default' : 'outline'}
                  className="h-7 px-2 text-xs"
                  onClick={() => setDiffMode('side-by-side')}
                >
                  Lado a Lado
                </Button>
                <Button
                  size="sm"
                  variant={diffMode === 'unified' ? 'default' : 'outline'}
                  className="h-7 px-2 text-xs"
                  onClick={() => setDiffMode('unified')}
                >
                  Unificado
                </Button>
              </div>
            </div>
            <DialogDescription>Revise as linhas alteradas antes de gravar no disco da VM.</DialogDescription>
          </DialogHeader>

          {diffLines.filter((l) => l.type !== 'same').length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Nenhuma diferença detectada.</p>
          ) : diffMode === 'side-by-side' ? (
            <div className="max-h-[55vh] overflow-auto rounded-md border bg-zinc-950 font-mono text-xs text-zinc-100">
              <div className="sticky top-0 z-10 grid grid-cols-2 border-b border-zinc-800 bg-zinc-900/95 text-[10px] font-semibold uppercase text-zinc-400">
                <div className="border-r border-zinc-800 px-3 py-1.5">Original (Disco)</div>
                <div className="px-3 py-1.5">Proposto (Editor)</div>
              </div>
              <div className="divide-y divide-zinc-900/60">
                {sideBySideRows.map((row, i) => (
                  <div key={i} className="grid grid-cols-2">
                    <div
                      className={`flex border-r border-zinc-800 px-2 py-0.5 ${
                        row.left?.type === 'removed'
                          ? 'bg-rose-500/20 text-rose-300'
                          : row.left
                            ? 'text-zinc-500'
                            : 'bg-zinc-900/40 text-transparent'
                      }`}
                    >
                      <span className="mr-2 inline-block w-7 shrink-0 select-none text-right opacity-60">
                        {row.left?.oldLineNum ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{row.left?.text ?? ' '}</span>
                    </div>
                    <div
                      className={`flex px-2 py-0.5 ${
                        row.right?.type === 'added'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : row.right
                            ? 'text-zinc-500'
                            : 'bg-zinc-900/40 text-transparent'
                      }`}
                    >
                      <span className="mr-2 inline-block w-7 shrink-0 select-none text-right opacity-60">
                        {row.right?.newLineNum ?? ''}
                      </span>
                      <span className="whitespace-pre-wrap break-all">{row.right?.text ?? ' '}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-h-[55vh] overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-xs text-zinc-100">
              {diffLines.map((line, i) => (
                <div
                  key={i}
                  className={
                    line.type === 'added'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : line.type === 'removed'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'text-zinc-500'
                  }
                >
                  <span className="mr-2 inline-block w-8 select-none text-right opacity-60">{line.lineNum}</span>
                  <span className="mr-2 select-none">
                    {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                  </span>
                  <span className="whitespace-pre-wrap break-all">{line.text}</span>
                </div>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDiffDialog(false)}>
              Voltar ao Editor
            </Button>
            <Button disabled={!canSave} onClick={triggerSave}>
              Confirmar e Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Copiar / Mover em Lote */}
      <Dialog open={Boolean(batchMoveCopy)} onOpenChange={(o) => !o && setBatchMoveCopy(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {batchMoveCopy === 'move' ? 'Mover' : 'Copiar'} {checkedPaths.size} item(ns)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Informe o diretório de destino ({rootMode ? 'caminho absoluto' : 'relativo a /aplicacoes'}).
            </DialogDescription>
          </DialogHeader>
          <Input
            value={batchDestDir}
            onChange={(e) => setBatchDestDir(e.target.value)}
            placeholder="/subpasta"
            className="font-mono text-xs"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setBatchMoveCopy(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!batchDestDir.trim() || batchMutation.isPending}
              onClick={() =>
                batchMoveCopy &&
                batchMutation.mutate({ action: batchMoveCopy, destinationDir: batchDestDir.trim() })
              }
            >
              {batchMoveCopy === 'move' ? 'Mover Agora' : 'Copiar Agora'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Novo Arquivo / Pasta */}
      <Dialog open={Boolean(createDialog)} onOpenChange={(o) => !o && setCreateDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{createDialog === 'folder' ? 'Nova Pasta' : 'Novo Arquivo'}</DialogTitle>
            <DialogDescription className="font-mono text-xs">Destino: {currentPath}</DialogDescription>
          </DialogHeader>
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={createDialog === 'folder' ? 'nome-da-pasta' : 'arquivo.yaml'}
            className="font-mono text-xs"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateDialog(null)}>
              Cancelar
            </Button>
            <Button disabled={!newName.trim() || createMutation.isPending} onClick={() => createMutation.mutate()}>
              Criar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Renomear */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(o) => !o && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Renomear</DialogTitle>
            <DialogDescription className="font-mono text-xs">{renameTarget?.path}</DialogDescription>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="font-mono text-xs"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Cancelar
            </Button>
            <Button disabled={!renameValue.trim() || renameMutation.isPending} onClick={() => renameMutation.mutate()}>
              Renomear
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Chmod */}
      <Dialog open={Boolean(chmodTarget)} onOpenChange={(o) => !o && setChmodTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5">
              Alterar Permissões (chmod — PIN)
              <InfoTip text="Define quem pode ler (4), alterar (2) ou executar (1) o arquivo/pasta no Linux. Ex: 0644 permite leitura pública e escrita só para o dono; 0600 protege chaves e .env." />
            </DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">{chmodTarget?.path}</DialogDescription>
          </DialogHeader>
          {(() => {
            const triplet = parseChmodTriplet(chmodValue);
            const toggleBit = (roleIdx: 0 | 1 | 2, mask: number) => {
              const next: [number, number, number] = [...triplet];
              next[roleIdx] = next[roleIdx] ^ mask;
              setChmodValue(`0${next[0]}${next[1]}${next[2]}`);
            };
            return (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={chmodValue}
                    onChange={(e) => setChmodValue(e.target.value)}
                    placeholder="0644 ou 0755"
                    aria-label="Modo octal chmod"
                    className="w-28 font-mono text-xs"
                  />
                  <Badge variant="outline" className="font-mono text-xs">
                    {formatChmodSymbolic(triplet)}
                  </Badge>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {CHMOD_PRESETS.map((preset) => (
                    <Button
                      key={preset.mode}
                      type="button"
                      size="sm"
                      variant={chmodValue.trim() === preset.mode ? 'default' : 'outline'}
                      className="h-6 px-2 font-mono text-[11px]"
                      onClick={() => setChmodValue(preset.mode)}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>

                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                        <th className="px-2.5 py-1.5">Escopo</th>
                        {CHMOD_BITS.map((b) => (
                          <th key={b.mask} className="px-2 py-1.5 text-center">
                            {b.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {CHMOD_ROLES.map((role) => (
                        <tr key={role.idx}>
                          <td className="px-2.5 py-2 font-medium">{role.label}</td>
                          {CHMOD_BITS.map((bit) => {
                            const checked = Boolean(triplet[role.idx] & bit.mask);
                            return (
                              <td key={bit.mask} className="px-2 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  aria-label={`${role.label} - ${bit.label}`}
                                  onChange={() => toggleBit(role.idx, bit.mask)}
                                  className="h-4 w-4 cursor-pointer accent-primary"
                                />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setChmodTarget(null)}>
              Cancelar
            </Button>
            <Button disabled={chmodMutation.isPending} onClick={() => chmodMutation.mutate()}>
              Aplicar chmod
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
