import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FileKey2,
  Globe,
  KeyRound,
  Lock,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { K8sConfigMap, K8sSecretRevealed, K8sSecretSummary } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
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
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { k8sApi } from '../api/k8s.api';

interface KvEntry {
  id: string;
  key: string;
  value: string;
  visible?: boolean;
}

function recordToEntries(data: Record<string, string>, defaultVisible: boolean): KvEntry[] {
  return Object.entries(data)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value], idx) => ({
      id: `${idx}-${key}`,
      key,
      value,
      visible: defaultVisible,
    }));
}

function entriesToRecord(entries: KvEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of entries) {
    const k = item.key.trim();
    if (!k) continue;
    out[k] = item.value;
  }
  return out;
}

function parseDotEnv(text: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim().replace(/^export\s+/, '');
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (key) parsed[key] = value;
  }
  return parsed;
}

function formatDotEnv(entries: KvEntry[]): string {
  return entries
    .filter((e) => e.key.trim().length > 0)
    .map((e) => {
      const needsQuotes = /[\s#"']/.test(e.value) || e.value.includes('\n');
      const val = needsQuotes ? JSON.stringify(e.value) : e.value;
      return `${e.key.trim()}=${val}`;
    })
    .join('\n');
}

export function ConfigsNetworkPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [selectedNs, setSelectedNs] = useState<string>('all');
  const [cmSearch, setCmSearch] = useState('');
  const [secretSearch, setSecretSearch] = useState('');
  const [ingressSearch, setIngressSearch] = useState('');
  const [serviceSearch, setServiceSearch] = useState('');

  // ConfigMap editor state
  const [editingCm, setEditingCm] = useState<K8sConfigMap | null>(null);
  const [cmEntries, setCmEntries] = useState<KvEntry[]>([]);
  const [cmRollout, setCmRollout] = useState(true);
  const [cmEnvText, setCmEnvText] = useState('');
  const [showCmImport, setShowCmImport] = useState(false);

  // Secret reveal/editor state (cleared immediately on close)
  const [revealedSecret, setRevealedSecret] = useState<K8sSecretRevealed | null>(null);
  const [secretEntries, setSecretEntries] = useState<KvEntry[]>([]);
  const [secretRollout, setSecretRollout] = useState(true);
  const [secretEnvText, setSecretEnvText] = useState('');
  const [showSecretImport, setShowSecretImport] = useState(false);

  // Create Ingress dialog state
  const [ingressOpen, setIngressOpen] = useState(false);
  const [ingNs, setIngNs] = useState('default');
  const [ingName, setIngName] = useState('');
  const [ingHost, setIngHost] = useState('');
  const [ingPath, setIngPath] = useState('/');
  const [ingServiceName, setIngServiceName] = useState('');
  const [ingServicePort, setIngServicePort] = useState('80');
  const [ingClass, setIngClass] = useState('traefik');

  // Create ConfigMap / Secret / PullSecret dialogs
  const [createKvKind, setCreateKvKind] = useState<'configmap' | 'secret' | null>(null);
  const [createKvName, setCreateKvName] = useState('');
  const [createKvText, setCreateKvText] = useState('');
  const [pullSecOpen, setPullSecOpen] = useState(false);
  const [pullSecName, setPullSecName] = useState('');
  const [pullSecServer, setPullSecServer] = useState('ghcr.io');
  const [pullSecUser, setPullSecUser] = useState('');
  const [pullSecPass, setPullSecPass] = useState('');
  const [pullSecEmail, setPullSecEmail] = useState('');

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
  });

  const namespaces = useMemo(() => overviewQuery.data?.namespaces ?? [], [overviewQuery.data]);

  // ConfigMaps and Secrets are queried per-namespace to avoid dumping cluster-wide metadata unnecessarily
  const activeSingleNs = useMemo(() => {
    if (selectedNs !== 'all') return selectedNs;
    const firstUserNs = namespaces.find((n) => !n.isSystem);
    return firstUserNs?.name ?? namespaces[0]?.name ?? 'default';
  }, [selectedNs, namespaces]);

  useEffect(() => {
    if (ingressOpen && namespaces.length > 0 && !namespaces.some((n) => n.name === ingNs)) {
      setIngNs(activeSingleNs);
    }
  }, [ingressOpen, namespaces, ingNs, activeSingleNs]);

  const configMapsQuery = useQuery({
    queryKey: queryKeys.k8s.configMaps(activeSingleNs),
    queryFn: () => k8sApi.getConfigMaps(activeSingleNs),
    enabled: Boolean(activeSingleNs),
  });

  const secretsQuery = useQuery({
    queryKey: queryKeys.k8s.secrets(activeSingleNs),
    queryFn: () => k8sApi.getSecrets(activeSingleNs),
    enabled: Boolean(activeSingleNs),
  });

  const ingressesQuery = useQuery({
    queryKey: queryKeys.k8s.ingresses(selectedNs),
    queryFn: () => k8sApi.getIngresses(selectedNs),
  });

  const servicesQuery = useQuery({
    queryKey: queryKeys.k8s.services(selectedNs),
    queryFn: () => k8sApi.getServices(selectedNs),
  });

  const ingressNsServicesQuery = useQuery({
    queryKey: queryKeys.k8s.services(ingNs),
    queryFn: () => k8sApi.getServices(ingNs),
    enabled: ingressOpen && Boolean(ingNs),
  });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.configMaps(activeSingleNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.secrets(activeSingleNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.ingresses(selectedNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.services(selectedNs) });
  };

  const updateCmMutation = useMutation({
    mutationFn: (vars: {
      namespace: string;
      name: string;
      data: Record<string, string>;
      rolloutWorkloads: boolean;
    }) =>
      k8sApi.updateConfigMap(vars.namespace, vars.name, {
        data: vars.data,
        rolloutWorkloads: vars.rolloutWorkloads,
      }),
    onSuccess: (res, vars) => {
      const restarted = res.restartedWorkloads.length
        ? ` Rollout disparado em: ${res.restartedWorkloads.join(', ')}.`
        : '';
      toast.success(`ConfigMap ${vars.name} salvo.${restarted}`);
      setEditingCm(null);
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.configMaps(vars.namespace) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar ConfigMap.'),
  });

  const revealSecretMutation = useMutation({
    mutationFn: (s: K8sSecretSummary) => k8sApi.revealSecret(s.namespace, s.name),
    onSuccess: (data) => {
      setRevealedSecret(data);
      setSecretEntries(recordToEntries(data.data, false));
      setSecretRollout(true);
      setShowSecretImport(false);
      setSecretEnvText('');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao revelar Secret.'),
  });

  const updateSecretMutation = useMutation({
    mutationFn: (vars: {
      namespace: string;
      name: string;
      data: Record<string, string>;
      rolloutWorkloads: boolean;
    }) =>
      k8sApi.updateSecret(vars.namespace, vars.name, {
        data: vars.data,
        rolloutWorkloads: vars.rolloutWorkloads,
      }),
    onSuccess: (res, vars) => {
      const restarted = res.restartedWorkloads.length
        ? ` Rollout disparado em: ${res.restartedWorkloads.join(', ')}.`
        : '';
      toast.success(`Secret ${vars.name} atualizado.${restarted}`);
      closeSecretDialog();
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.secrets(vars.namespace) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar Secret.'),
  });

  const createIngressMutation = useMutation({
    mutationFn: () =>
      k8sApi.createIngress(ingNs, {
        name: ingName.trim(),
        host: ingHost.trim(),
        path: ingPath.trim() || '/',
        serviceName: ingServiceName.trim(),
        servicePort: Number(ingServicePort) || 80,
        ingressClass: ingClass.trim() || 'traefik',
      }),
    onSuccess: (created) => {
      toast.success(`Ingress ${created.namespace}/${created.name} criado.`);
      setIngressOpen(false);
      setIngName('');
      setIngHost('');
      setIngPath('/');
      setIngServiceName('');
      setIngServicePort('80');
      void qc.invalidateQueries({ queryKey: ['k8s', 'ingresses'] });
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar Ingress.'),
  });

  const deleteIngressMutation = useMutation({
    mutationFn: ({ ns, name }: { ns: string; name: string }) => k8sApi.deleteIngress(ns, name),
    onSuccess: (_, { ns, name }) => {
      toast.success(`Ingress ${ns}/${name} removido.`);
      void qc.invalidateQueries({ queryKey: ['k8s', 'ingresses'] });
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover Ingress.'),
  });

  const deleteServiceMutation = useMutation({
    mutationFn: ({ ns, name }: { ns: string; name: string }) => k8sApi.deleteService(ns, name),
    onSuccess: (_, { ns, name }) => {
      toast.success(`Service ${ns}/${name} removido.`);
      void qc.invalidateQueries({ queryKey: ['k8s', 'services'] });
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover Service.'),
  });

  const createKvMutation = useMutation({
    mutationFn: async (): Promise<unknown> => {
      const data = parseDotEnv(createKvText);
      const body = { name: createKvName.trim().toLowerCase(), data };
      if (createKvKind === 'secret') {
        return k8sApi.createSecret(activeSingleNs, body);
      }
      return k8sApi.createConfigMap(activeSingleNs, body);
    },
    onSuccess: () => {
      toast.success(
        `${createKvKind === 'secret' ? 'Secret' : 'ConfigMap'} "${createKvName.trim()}" criado em ${activeSingleNs}.`,
      );
      setCreateKvKind(null);
      setCreateKvName('');
      setCreateKvText('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar recurso.'),
  });

  const deleteCmMutation = useMutation({
    mutationFn: ({ ns, name }: { ns: string; name: string }) => k8sApi.deleteConfigMap(ns, name),
    onSuccess: (_, { ns, name }) => {
      toast.success(`ConfigMap ${ns}/${name} removido.`);
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.configMaps(ns) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir ConfigMap.'),
  });

  const deleteSecretMutation = useMutation({
    mutationFn: ({ ns, name }: { ns: string; name: string }) => k8sApi.deleteSecret(ns, name),
    onSuccess: (_, { ns, name }) => {
      toast.success(`Secret ${ns}/${name} removido.`);
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.secrets(ns) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir Secret.'),
  });

  const createPullSecretMutation = useMutation({
    mutationFn: () =>
      k8sApi.createPullSecret(activeSingleNs, {
        name: pullSecName.trim().toLowerCase(),
        server: pullSecServer.trim(),
        username: pullSecUser.trim(),
        password: pullSecPass,
        email: pullSecEmail.trim() || undefined,
      }),
    onSuccess: (created) => {
      toast.success(`ImagePullSecret "${created.name}" criado em ${activeSingleNs}.`);
      setPullSecOpen(false);
      setPullSecName('');
      setPullSecUser('');
      setPullSecPass('');
      setPullSecEmail('');
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.secrets(activeSingleNs) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar Registry Secret.'),
  });

  const openEditConfigMap = (cm: K8sConfigMap) => {
    setEditingCm(cm);
    setCmEntries(recordToEntries(cm.data, true));
    setCmRollout(true);
    setShowCmImport(false);
    setCmEnvText('');
  };

  const closeSecretDialog = () => {
    setRevealedSecret(null);
    setSecretEntries([]);
    setSecretEnvText('');
    setShowSecretImport(false);
  };

  const mergeDotEnv = (
    envText: string,
    current: KvEntry[],
    setter: (next: KvEntry[]) => void,
    defaultVisible: boolean,
  ) => {
    const parsed = parseDotEnv(envText);
    const keys = Object.keys(parsed);
    if (keys.length === 0) {
      toast.error('Nenhum par CHAVE=VALOR válido encontrado.');
      return;
    }
    const merged = { ...entriesToRecord(current), ...parsed };
    setter(recordToEntries(merged, defaultVisible));
    toast.success(`${keys.length} chave(s) importada(s) do formato .env.`);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado para a área de transferência.`);
    } catch {
      toast.error('Não foi possível copiar para a área de transferência.');
    }
  };

  const filteredConfigMaps = useMemo(() => {
    const q = cmSearch.trim().toLowerCase();
    return (configMapsQuery.data ?? []).filter(
      (cm) =>
        !q ||
        cm.name.toLowerCase().includes(q) ||
        Object.keys(cm.data).some((k) => k.toLowerCase().includes(q)),
    );
  }, [configMapsQuery.data, cmSearch]);
  const cmPagination = usePagination(filteredConfigMaps, {
    defaultPageSize: 20,
    resetKey: `${activeSingleNs}|${cmSearch}`,
  });

  const filteredSecrets = useMemo(() => {
    const q = secretSearch.trim().toLowerCase();
    return (secretsQuery.data ?? []).filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.type.toLowerCase().includes(q) ||
        s.keys.some((k) => k.key.toLowerCase().includes(q)),
    );
  }, [secretsQuery.data, secretSearch]);
  const secretsPagination = usePagination(filteredSecrets, {
    defaultPageSize: 20,
    resetKey: `${activeSingleNs}|${secretSearch}`,
  });

  const filteredIngresses = useMemo(() => {
    const q = ingressSearch.trim().toLowerCase();
    return (ingressesQuery.data ?? []).filter(
      (ing) =>
        !q ||
        ing.name.toLowerCase().includes(q) ||
        ing.namespace.toLowerCase().includes(q) ||
        ing.paths.some(
          (p) =>
            p.host.toLowerCase().includes(q) ||
            p.serviceName.toLowerCase().includes(q),
        ),
    );
  }, [ingressesQuery.data, ingressSearch]);
  const ingressesPagination = usePagination(filteredIngresses, {
    defaultPageSize: 20,
    resetKey: `${selectedNs}|${ingressSearch}`,
  });

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return (servicesQuery.data ?? []).filter(
      (svc) =>
        !q ||
        svc.name.toLowerCase().includes(q) ||
        svc.namespace.toLowerCase().includes(q) ||
        svc.type.toLowerCase().includes(q) ||
        (svc.clusterIp ?? '').toLowerCase().includes(q),
    );
  }, [servicesQuery.data, serviceSearch]);
  const servicesPagination = usePagination(filteredServices, {
    defaultPageSize: 20,
    resetKey: `${selectedNs}|${serviceSearch}`,
  });

  return (
    <div>
      <PageHeader
        title="Configs, Secrets & Rede K3s"
        description="Gestão segura de ConfigMaps, Secrets mascarados por padrão, Ingresses Traefik e Services."
        actions={
          <div className="flex max-w-full items-center gap-2">
            <select
              value={selectedNs}
              onChange={(e) => setSelectedNs(e.target.value)}
              className="h-9 min-w-0 max-w-full flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs sm:flex-initial"
            >
              <option value="all">Todos namespaces (Configs: {activeSingleNs})</option>
              {namespaces.map((ns) => (
                <option key={ns.name} value={ns.name}>
                  {ns.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      <Tabs defaultValue="configmaps" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="configmaps" className="gap-1.5">
            <FileKey2 className="h-3.5 w-3.5" /> ConfigMaps ({configMapsQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="secrets" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" /> Secrets ({secretsQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="ingresses" className="gap-1.5">
            <Globe className="h-3.5 w-3.5" /> Ingresses ({ingressesQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="services" className="gap-1.5">
            <Network className="h-3.5 w-3.5" /> Services ({servicesQuery.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        {/* CONFIGMAPS */}
        <TabsContent value="configmaps" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={cmSearch}
                  onChange={(e) => setCmSearch(e.target.value)}
                  placeholder="Filtrar ConfigMap ou chave..."
                  aria-label="Filtrar ConfigMaps"
                  className="h-8 pl-8 font-mono text-xs"
                />
              </div>
              <span>
                Namespace ativo: <strong className="font-mono text-foreground">{activeSingleNs}</strong>
              </span>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setCreateKvKind('configmap');
                setCreateKvName('');
                setCreateKvText('');
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Novo ConfigMap (PIN)
            </Button>
          </div>

          {configMapsQuery.isError ? (
            <QueryErrorCard
              error={configMapsQuery.error}
              title="Erro ao listar ConfigMaps"
              onRetry={() => void configMapsQuery.refetch()}
              isRetrying={configMapsQuery.isFetching}
            />
          ) : configMapsQuery.isLoading ? (
            <Skeleton className="h-56 w-full" />
          ) : !filteredConfigMaps.length ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                Nenhum ConfigMap encontrado em <span className="font-mono">{activeSingleNs}</span>.
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid items-start gap-3 md:grid-cols-2">
                {cmPagination.pageItems.map((cm) => {
                const keys = Object.keys(cm.data);
                return (
                  <Card key={`${cm.namespace}-${cm.name}`}>
                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <CardTitle className="truncate font-mono text-sm">{cm.name}</CardTitle>
                          <CardDescription className="font-mono text-[11px]">
                            {cm.namespace} · {cm.keysCount} chave(s)
                            {cm.createdAt ? ` · ${formatDateTime(cm.createdAt)}` : ''}
                          </CardDescription>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => openEditConfigMap(cm)}>
                            <Pencil className="h-3 w-3" /> Editar
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" asChild>
                            <Link
                              to={`/k8s/yaml?kind=ConfigMap&namespace=${encodeURIComponent(cm.namespace)}&name=${encodeURIComponent(cm.name)}`}
                            >
                              <FileCode2 className="h-3 w-3" />
                            </Link>
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-rose-500"
                            title="Excluir ConfigMap (PIN)"
                            disabled={deleteCmMutation.isPending}
                            onClick={async () => {
                              if (await confirm(`Excluir ConfigMap ${cm.namespace}/${cm.name}?`)) {
                                deleteCmMutation.mutate({ ns: cm.namespace, name: cm.name });
                              }
                            }}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {keys.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Sem chaves definidas.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {keys.slice(0, 12).map((k) => (
                            <Badge key={k} variant="secondary" className="max-w-full truncate font-mono text-[11px]">
                              {k}
                            </Badge>
                          ))}
                          {keys.length > 12 && (
                            <Badge variant="outline" className="font-mono text-[11px]">
                              +{keys.length - 12} chaves
                            </Badge>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
                })}
              </div>
              <DataTablePagination
                page={cmPagination.page}
                pageSize={cmPagination.pageSize}
                total={cmPagination.total}
                onPageChange={cmPagination.setPage}
                onPageSizeChange={cmPagination.setPageSize}
              />
            </>
          )}
        </TabsContent>

        {/* SECRETS */}
        <TabsContent value="secrets" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                OWASP Zero-Exposure: valores de Secrets nunca são trafegados na listagem. A leitura explícita exige{' '}
                <strong>PIN Sudo</strong> e gera registro em auditoria.
              </span>
            </div>
            <span className="font-mono">ns: {activeSingleNs}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={secretSearch}
                onChange={(e) => setSecretSearch(e.target.value)}
                placeholder="Filtrar Secret, tipo ou chave..."
                aria-label="Filtrar Secrets"
                className="h-8 pl-8 font-mono text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setPullSecOpen(true);
                }}
              >
                <KeyRound className="h-3.5 w-3.5" /> Registry Secret (imagePullSecret)
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setCreateKvKind('secret');
                  setCreateKvName('');
                  setCreateKvText('');
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Novo Secret (PIN)
              </Button>
            </div>
          </div>

          {secretsQuery.isError ? (
            <QueryErrorCard
              error={secretsQuery.error}
              title="Erro ao listar Secrets"
              onRetry={() => void secretsQuery.refetch()}
              isRetrying={secretsQuery.isFetching}
            />
          ) : secretsQuery.isLoading ? (
            <Skeleton className="h-56 w-full" />
          ) : !filteredSecrets.length ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                Nenhum Secret encontrado em <span className="font-mono">{activeSingleNs}</span>.
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="space-y-2.5">
                {secretsPagination.pageItems.map((secret) => (
                <Card key={`${secret.namespace}-${secret.name}`}>
                  <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Lock className="h-3.5 w-3.5 text-amber-500" />
                        <span className="font-mono text-sm font-semibold">{secret.name}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {secret.type}
                        </Badge>
                        {secret.createdAt && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {formatDateTime(secret.createdAt)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {secret.keys.length === 0 ? (
                          <span className="text-xs text-muted-foreground">Sem chaves</span>
                        ) : (
                          secret.keys.map((item) => (
                            <Badge key={item.key} variant="secondary" className="font-mono text-[11px]">
                              {item.key} · {formatBytes(item.sizeBytes, 0)}
                            </Badge>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={revealSecretMutation.isPending}
                        onClick={() => revealSecretMutation.mutate(secret)}
                      >
                        <Eye className="h-3.5 w-3.5" /> Revelar / Editar (PIN)
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-rose-500"
                        title="Excluir Secret (PIN)"
                        disabled={deleteSecretMutation.isPending}
                        onClick={async () => {
                          if (await confirm(`Excluir Secret ${secret.namespace}/${secret.name}?`)) {
                            deleteSecretMutation.mutate({ ns: secret.namespace, name: secret.name });
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
              </div>
              <DataTablePagination
                page={secretsPagination.page}
                pageSize={secretsPagination.pageSize}
                total={secretsPagination.total}
                onPageChange={secretsPagination.setPage}
                onPageSizeChange={secretsPagination.setPageSize}
              />
            </>
          )}
        </TabsContent>

        {/* INGRESSES */}
        <TabsContent value="ingresses" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={ingressSearch}
                onChange={(e) => setIngressSearch(e.target.value)}
                placeholder="Filtrar Ingress, host ou service..."
                aria-label="Filtrar Ingresses"
                className="h-8 pl-8 font-mono text-xs"
              />
            </div>
            <Button
              size="sm"
              onClick={() => {
                setIngNs(activeSingleNs);
                setIngressOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Novo Ingress (PIN)
            </Button>
          </div>

          <Card>
            <CardContent className="p-0">
              {ingressesQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={ingressesQuery.error}
                    title="Erro ao listar Ingresses"
                    onRetry={() => void ingressesQuery.refetch()}
                    isRetrying={ingressesQuery.isFetching}
                  />
                </div>
              ) : ingressesQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : !filteredIngresses.length ? (
                <p className="py-12 text-center text-sm text-muted-foreground">Nenhum Ingress encontrado.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Namespace / Nome</th>
                          <th className="px-4 py-2.5">Classe</th>
                          <th className="px-4 py-2.5">Rotas & Backends</th>
                          <th className="px-4 py-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono">
                        {ingressesPagination.pageItems.map((ing) => (
                        <tr key={`${ing.namespace}-${ing.name}`} className="hover:bg-muted/30">
                          <td className="px-4 py-3 align-top">
                            <div className="text-[11px] text-muted-foreground">{ing.namespace}</div>
                            <div className="font-semibold">{ing.name}</div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <Badge variant="outline">{ing.ingressClass ?? 'default'}</Badge>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <div className="space-y-1">
                              {ing.paths.map((p, idx) => {
                                const isWildcard = !p.host || p.host.includes('*');
                                return (
                                  <div key={`${p.host}-${p.path}-${idx}`} className="flex flex-wrap items-center gap-2">
                                    {isWildcard ? (
                                      <Badge variant="outline" className="font-mono text-[11px]">
                                        {p.host || '*'}
                                        {p.path}
                                      </Badge>
                                    ) : (
                                      <a
                                        href={`https://${p.host}${p.path}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-primary underline-offset-4 hover:underline"
                                      >
                                        https://{p.host}
                                        {p.path}
                                      </a>
                                    )}
                                    <span className="text-muted-foreground">
                                      → {p.serviceName}:{p.servicePort}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                            <div className="inline-flex gap-1">
                              <Button size="sm" variant="ghost" className="h-7 px-2" asChild title="Abrir YAML">
                                <Link
                                  to={`/k8s/yaml?kind=Ingress&namespace=${encodeURIComponent(ing.namespace)}&name=${encodeURIComponent(ing.name)}`}
                                >
                                  <FileCode2 className="h-3.5 w-3.5" />
                                </Link>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-rose-500"
                                title="Excluir Ingress (PIN)"
                                disabled={deleteIngressMutation.isPending}
                                onClick={async () => {
                                  if (await confirm(`Excluir Ingress ${ing.namespace}/${ing.name}?`)) {
                                    deleteIngressMutation.mutate({ ns: ing.namespace, name: ing.name });
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={ingressesPagination.page}
                      pageSize={ingressesPagination.pageSize}
                      total={ingressesPagination.total}
                      onPageChange={ingressesPagination.setPage}
                      onPageSizeChange={ingressesPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* SERVICES */}
        <TabsContent value="services" className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              placeholder="Filtrar Service por nome, tipo ou IP..."
              aria-label="Filtrar Services"
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          <Card>
            <CardContent className="p-0">
              {servicesQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={servicesQuery.error}
                    title="Erro ao listar Services"
                    onRetry={() => void servicesQuery.refetch()}
                    isRetrying={servicesQuery.isFetching}
                  />
                </div>
              ) : servicesQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : !filteredServices.length ? (
                <p className="py-12 text-center text-sm text-muted-foreground">Nenhum Service encontrado.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Namespace / Service</th>
                          <th className="px-4 py-2.5">Tipo</th>
                          <th className="px-4 py-2.5">Cluster IP</th>
                          <th className="px-4 py-2.5">Portas</th>
                          <th className="px-4 py-2.5">Selector</th>
                          <th className="px-4 py-2.5 text-right">YAML</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {servicesPagination.pageItems.map((svc) => (
                        <tr key={`${svc.namespace}-${svc.name}`} className="hover:bg-muted/30">
                          <td className="px-4 py-2.5">
                            <div className="text-[11px] text-muted-foreground">{svc.namespace}</div>
                            <div className="font-semibold">{svc.name}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge variant={svc.type === 'LoadBalancer' ? 'success' : 'secondary'}>{svc.type}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">{svc.clusterIp ?? 'None'}</td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {svc.ports.map((p, idx) => (
                                <Badge key={idx} variant="outline" className="text-[11px]">
                                  {p.port}→{p.targetPort}/{p.protocol}
                                  {p.nodePort ? ` (NP:${p.nodePort})` : ''}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {Object.entries(svc.selector).map(([k, v]) => (
                                <span key={k} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                  {k}={v}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex gap-1">
                              <Button size="sm" variant="ghost" className="h-7 px-2" asChild>
                                <Link
                                  to={`/k8s/yaml?kind=Service&namespace=${encodeURIComponent(svc.namespace)}&name=${encodeURIComponent(svc.name)}`}
                                >
                                  <FileCode2 className="h-3.5 w-3.5" />
                                </Link>
                              </Button>
                              {svc.name !== 'kubernetes' && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7 text-rose-500"
                                  title="Excluir Service (PIN)"
                                  disabled={deleteServiceMutation.isPending}
                                  onClick={async () => {
                                    if (await confirm(`Excluir Service ${svc.namespace}/${svc.name}?`)) {
                                      deleteServiceMutation.mutate({ ns: svc.namespace, name: svc.name });
                                    }
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={servicesPagination.page}
                      pageSize={servicesPagination.pageSize}
                      total={servicesPagination.total}
                      onPageChange={servicesPagination.setPage}
                      onPageSizeChange={servicesPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* DIALOG EDITAR CONFIGMAP */}
      <Dialog open={Boolean(editingCm)} onOpenChange={(o) => !o && setEditingCm(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              ConfigMap — {editingCm?.namespace}/{editingCm?.name}
            </DialogTitle>
            <DialogDescription>Edite chaves, importe/exporte .env e salve com proteção de PIN.</DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setCmEntries((prev) => [...prev, { id: `new-${Date.now()}`, key: '', value: '', visible: true }])
              }
            >
              <Plus className="h-3.5 w-3.5" /> Nova Chave
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowCmImport((s) => !s)}>
              <Upload className="h-3.5 w-3.5" /> Importar .env
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void copyText(formatDotEnv(cmEntries), '.env do ConfigMap')}
            >
              <Copy className="h-3.5 w-3.5" /> Copiar .env
            </Button>
          </div>

          {showCmImport && (
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <textarea
                value={cmEnvText}
                onChange={(e) => setCmEnvText(e.target.value)}
                rows={4}
                placeholder={'NODE_ENV=production\nPORT=3000'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
              <Button
                size="sm"
                onClick={() => {
                  mergeDotEnv(cmEnvText, cmEntries, setCmEntries, true);
                  setCmEnvText('');
                  setShowCmImport(false);
                }}
              >
                Mesclar Chaves
              </Button>
            </div>
          )}

          <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
            {cmEntries.map((entry, idx) => (
              <div key={entry.id} className="grid grid-cols-1 gap-2 rounded-md border p-2 sm:grid-cols-[200px_1fr_auto]">
                <Input
                  value={entry.key}
                  onChange={(e) =>
                    setCmEntries((prev) => prev.map((it, i) => (i === idx ? { ...it, key: e.target.value } : it)))
                  }
                  placeholder="CHAVE"
                  className="font-mono text-xs"
                />
                <textarea
                  value={entry.value}
                  onChange={(e) =>
                    setCmEntries((prev) => prev.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it)))
                  }
                  rows={entry.value.includes('\n') ? Math.min(6, entry.value.split('\n').length + 1) : 1}
                  placeholder="valor"
                  className="min-h-9 w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
                />
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-9 w-9 text-rose-500"
                  onClick={() => setCmEntries((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between rounded-md border px-3 py-2">
            <div>
              <p className="text-xs font-medium">Auto-Rollout em Workloads Dependentes</p>
              <p className="text-[11px] text-muted-foreground">
                Reinicia Deployments/StatefulSets que referenciam este ConfigMap para aplicar as mudanças.
              </p>
            </div>
            <Switch checked={cmRollout} onCheckedChange={setCmRollout} />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingCm(null)}>
              Cancelar
            </Button>
            <Button
              disabled={updateCmMutation.isPending || !editingCm}
              onClick={() => {
                if (!editingCm) return;
                updateCmMutation.mutate({
                  namespace: editingCm.namespace,
                  name: editingCm.name,
                  data: entriesToRecord(cmEntries),
                  rolloutWorkloads: cmRollout,
                });
              }}
            >
              Salvar ConfigMap (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG REVELAR & EDITAR SECRET */}
      <Dialog open={Boolean(revealedSecret)} onOpenChange={(o) => !o && closeSecretDialog()}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-mono text-sm">
              <Lock className="h-4 w-4 text-amber-500" />
              Secret — {revealedSecret?.namespace}/{revealedSecret?.name}
            </DialogTitle>
            <DialogDescription>
              Valores decodificados em memória local; ao fechar este modal todos os segredos são limpos do estado.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setSecretEntries((prev) => [...prev, { id: `sec-${Date.now()}`, key: '', value: '', visible: true }])
              }
            >
              <Plus className="h-3.5 w-3.5" /> Nova Chave
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowSecretImport((s) => !s)}>
              <Upload className="h-3.5 w-3.5" /> Importar .env
            </Button>
          </div>

          {showSecretImport && (
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <textarea
                value={secretEnvText}
                onChange={(e) => setSecretEnvText(e.target.value)}
                rows={4}
                placeholder={'API_KEY=valor_secreto'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
              <Button
                size="sm"
                onClick={() => {
                  mergeDotEnv(secretEnvText, secretEntries, setSecretEntries, false);
                  setSecretEnvText('');
                  setShowSecretImport(false);
                }}
              >
                Mesclar Chaves
              </Button>
            </div>
          )}

          <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
            {secretEntries.map((entry, idx) => (
              <div
                key={entry.id}
                className="grid grid-cols-1 gap-2 rounded-md border p-2 sm:grid-cols-[190px_1fr_auto]"
              >
                <Input
                  value={entry.key}
                  onChange={(e) =>
                    setSecretEntries((prev) => prev.map((it, i) => (i === idx ? { ...it, key: e.target.value } : it)))
                  }
                  placeholder="CHAVE"
                  className="font-mono text-xs"
                />
                <Input
                  type={entry.visible ? 'text' : 'password'}
                  value={entry.value}
                  onChange={(e) =>
                    setSecretEntries((prev) =>
                      prev.map((it, i) => (i === idx ? { ...it, value: e.target.value } : it)),
                    )
                  }
                  placeholder="valor secreto"
                  className="font-mono text-xs"
                />
                <div className="flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9"
                    title={entry.visible ? 'Ocultar' : 'Mostrar'}
                    onClick={() =>
                      setSecretEntries((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, visible: !it.visible } : it)),
                      )
                    }
                  >
                    {entry.visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9"
                    title="Copiar valor"
                    onClick={() => void copyText(entry.value, `Valor de ${entry.key}`)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9 text-rose-500"
                    onClick={() => setSecretEntries((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between rounded-md border px-3 py-2">
            <div>
              <p className="text-xs font-medium">Auto-Rollout em Workloads Dependentes</p>
              <p className="text-[11px] text-muted-foreground">
                Reinicia workloads que usam este Secret via envFrom/env/volume.
              </p>
            </div>
            <Switch checked={secretRollout} onCheckedChange={setSecretRollout} />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeSecretDialog}>
              Fechar
            </Button>
            <Button
              disabled={updateSecretMutation.isPending || !revealedSecret}
              onClick={() => {
                if (!revealedSecret) return;
                updateSecretMutation.mutate({
                  namespace: revealedSecret.namespace,
                  name: revealedSecret.name,
                  data: entriesToRecord(secretEntries),
                  rolloutWorkloads: secretRollout,
                });
              }}
            >
              Salvar Secret (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG CRIAR INGRESS */}
      <Dialog open={ingressOpen} onOpenChange={setIngressOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Novo Ingress (Traefik / K3s)</DialogTitle>
            <DialogDescription>Exponha um Service HTTP através do Ingress Controller do cluster (PIN).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Namespace</label>
                <select
                  value={ingNs}
                  onChange={(e) => {
                    setIngNs(e.target.value);
                    setIngServiceName('');
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                >
                  {namespaces.map((ns) => (
                    <option key={ns.name} value={ns.name}>
                      {ns.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Nome do Ingress</label>
                <Input
                  value={ingName}
                  onChange={(e) => setIngName(e.target.value)}
                  placeholder="meu-app-ingress"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-[1fr_110px] gap-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Host (domínio)</label>
                <Input
                  value={ingHost}
                  onChange={(e) => setIngHost(e.target.value)}
                  placeholder="app.seudominio.com"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Path</label>
                <Input
                  value={ingPath}
                  onChange={(e) => setIngPath(e.target.value)}
                  placeholder="/"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-[1fr_100px] gap-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Service de Destino</label>
                <select
                  value={ingServiceName}
                  onChange={(e) => {
                    const name = e.target.value;
                    setIngServiceName(name);
                    const found = ingressNsServicesQuery.data?.find((s) => s.name === name);
                    if (found?.ports[0]) {
                      setIngServicePort(String(found.ports[0].port));
                    }
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                >
                  <option value="">Selecione um Service...</option>
                  {(ingressNsServicesQuery.data ?? []).map((svc) => (
                    <option key={svc.name} value={svc.name}>
                      {svc.name} ({svc.ports.map((p) => p.port).join(', ') || 'sem porta'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Porta</label>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={ingServicePort}
                  onChange={(e) => setIngServicePort(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Ingress Class</label>
              <Input
                value={ingClass}
                onChange={(e) => setIngClass(e.target.value)}
                placeholder="traefik"
                className="font-mono text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIngressOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={
                createIngressMutation.isPending || !ingName.trim() || !ingHost.trim() || !ingServiceName.trim()
              }
              onClick={() => createIngressMutation.mutate()}
            >
              Criar Ingress
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG CRIAR CONFIGMAP / SECRET */}
      <Dialog open={Boolean(createKvKind)} onOpenChange={(o) => !o && setCreateKvKind(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Novo {createKvKind === 'secret' ? 'Secret (Opaque)' : 'ConfigMap'} em {activeSingleNs}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Informe o nome (RFC-1123) e os pares CHAVE=VALOR (um por linha). Exige PIN Sudo.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Nome</label>
              <Input
                value={createKvName}
                onChange={(e) => setCreateKvName(e.target.value)}
                placeholder={createKvKind === 'secret' ? 'app-secrets' : 'app-config'}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Chaves (.env)</label>
              <textarea
                value={createKvText}
                onChange={(e) => setCreateKvText(e.target.value)}
                rows={6}
                placeholder={'NODE_ENV=production\nAPI_URL=https://api.exemplo.com'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateKvKind(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!createKvName.trim() || createKvMutation.isPending}
              onClick={() => createKvMutation.mutate()}
            >
              Criar (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG CRIAR REGISTRY SECRET (imagePullSecret) */}
      <Dialog open={pullSecOpen} onOpenChange={setPullSecOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Novo Registry Secret (imagePullSecret) em {activeSingleNs}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cria um Secret <code>kubernetes.io/dockerconfigjson</code> para pull de imagens privadas (GHCR, Docker Hub,
              GitLab).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Nome do Secret</label>
                <Input
                  value={pullSecName}
                  onChange={(e) => setPullSecName(e.target.value)}
                  placeholder="ghcr-secret"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Servidor Registry</label>
                <Input
                  value={pullSecServer}
                  onChange={(e) => setPullSecServer(e.target.value)}
                  placeholder="ghcr.io"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Usuário</label>
                <Input
                  value={pullSecUser}
                  onChange={(e) => setPullSecUser(e.target.value)}
                  placeholder="usuario"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Token / Senha</label>
                <Input
                  type="password"
                  value={pullSecPass}
                  onChange={(e) => setPullSecPass(e.target.value)}
                  placeholder="ghp_..."
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">E-mail (opcional)</label>
              <Input
                value={pullSecEmail}
                onChange={(e) => setPullSecEmail(e.target.value)}
                placeholder="dev@exemplo.com"
                className="font-mono text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPullSecOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={
                !pullSecName.trim() ||
                !pullSecServer.trim() ||
                !pullSecUser.trim() ||
                !pullSecPass ||
                createPullSecretMutation.isPending
              }
              onClick={() => createPullSecretMutation.mutate()}
            >
              Criar ImagePullSecret (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
