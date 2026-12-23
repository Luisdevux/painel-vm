import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Box,
  Check,
  CheckCircle2,
  Code2,
  Container,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  Store,
  Trash2,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AppCatalogItem,
  DeployEnvEntry,
  DeployRuntime,
  LaunchAppRequest,
  LaunchAppResponse,
  ManagedAppSummary,
  ResourcePreset,
} from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { usePanelPreferences } from '@/features/overview/hooks/use-overview';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { deployApi } from '../api/deploy.api';
import { parseAccessEmails } from '../lib/app-store';

const PRESET_CARDS: Array<{
  id: ResourcePreset;
  title: string;
  subtitle: string;
  specs: string;
}> = [
  {
    id: 'economic',
    title: 'Econômico',
    subtitle: 'Apps leves, status pages, sites simples',
    specs: '128–384 MiB RAM · 0.3 vCPU',
  },
  {
    id: 'standard',
    title: 'Padrão',
    subtitle: 'Ideal para n8n, Grafana, bancos médios',
    specs: '256–768 MiB RAM · 0.75 vCPU',
  },
  {
    id: 'intense',
    title: 'Intenso',
    subtitle: 'Cargas maiores, mídia, APIs pesadas',
    specs: '512–1536 MiB RAM · 1.5 vCPU',
  },
];

const STORAGE_SIZES = ['1Gi', '2Gi', '5Gi', '10Gi', '20Gi'];

interface CustomStackPreset {
  id: 'oci' | 'node' | 'nginx' | 'caddy' | 'python' | 'go';
  label: string;
  subtitle: string;
  image: string;
  imagePlaceholder: string;
  port: number;
  enableStorage: boolean;
  mountPath: string;
  healthCheckPath: string;
  resourcePreset: ResourcePreset;
}

const CUSTOM_STACK_PRESETS: CustomStackPreset[] = [
  {
    id: 'oci',
    label: 'Imagem Própria (API / App)',
    subtitle: 'Docker Hub, GHCR ou GitLab Registry (sem nginx)',
    image: '',
    imagePlaceholder: 'usuario/minha-api:latest',
    port: 3000,
    enableStorage: false,
    mountPath: '/data',
    healthCheckPath: '/health',
    resourcePreset: 'standard',
  },
  {
    id: 'node',
    label: 'Node.js / Next / Fastify',
    subtitle: 'Container Node/TypeScript ou frontend SSR',
    image: 'node:22-alpine',
    imagePlaceholder: 'usuario/meu-app-node:latest',
    port: 3000,
    enableStorage: false,
    mountPath: '/app/data',
    healthCheckPath: '/health',
    resourcePreset: 'standard',
  },
  {
    id: 'nginx',
    label: 'Nginx (Estático / SPA)',
    subtitle: 'Sites estáticos, React/Vite build ou proxy Nginx',
    image: 'nginx:alpine',
    imagePlaceholder: 'nginx:alpine',
    port: 80,
    enableStorage: true,
    mountPath: '/usr/share/nginx/html',
    healthCheckPath: '/',
    resourcePreset: 'economic',
  },
  {
    id: 'caddy',
    label: 'Caddy (Web Server / SPA)',
    subtitle: 'Servidor web moderno leve alternativo ao Nginx',
    image: 'caddy:2-alpine',
    imagePlaceholder: 'caddy:2-alpine',
    port: 80,
    enableStorage: true,
    mountPath: '/usr/share/caddy',
    healthCheckPath: '/',
    resourcePreset: 'economic',
  },
  {
    id: 'python',
    label: 'Python (FastAPI / Django)',
    subtitle: 'APIs Uvicorn/Gunicorn ou workers Python',
    image: 'python:3.12-slim',
    imagePlaceholder: 'usuario/minha-api-py:latest',
    port: 8000,
    enableStorage: false,
    mountPath: '/app/data',
    healthCheckPath: '/health',
    resourcePreset: 'standard',
  },
  {
    id: 'go',
    label: 'Go / Binário / Serviço',
    subtitle: 'Microsserviços compilados leves em porta 8080',
    image: '',
    imagePlaceholder: 'ghcr.io/usuario/servico-go:latest',
    port: 8080,
    enableStorage: false,
    mountPath: '/data',
    healthCheckPath: '/health',
    resourcePreset: 'economic',
  },
];

const INGRESS_LABELS: Record<string, { title: string; subtitle: string }> = {
  traefik: {
    title: 'Traefik (Padrão K3s)',
    subtitle: 'Ingress nativo do K3s + Cloudflare Tunnel (sem precisar de Nginx)',
  },
  nginx: {
    title: 'NGINX Ingress Controller',
    subtitle: 'Gera Ingress com ingressClassName: nginx (clusters com Ingress-NGINX)',
  },
  direct: {
    title: 'Cloudflare Tunnel Direto',
    subtitle: 'Aponta o túnel direto para o Service interno (sem criar objeto Ingress)',
  },
};

function slugifyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function AppStoreDeployPage() {
  const qc = useQueryClient();
  const { data: prefs } = usePanelPreferences();
  const { data: session } = useAuthSession();

  const catalogQuery = useQuery({
    queryKey: queryKeys.deploy.catalog,
    queryFn: deployApi.getCatalog,
    staleTime: 30_000,
  });

  const managedAppsQuery = useQuery({
    queryKey: queryKeys.deploy.managedApps,
    queryFn: deployApi.listManagedApps,
    refetchInterval: 15_000,
  });

  const catalog = catalogQuery.data;
  const managedApps = managedAppsQuery.data ?? [];

  const [activeTab, setActiveTab] = useState('store');
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [categoryFilter, setCategoryFilter] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');

  // --- Estado do Assistente ---
  const [runtime, setRuntime] = useState<DeployRuntime>('k3s');
  const [runtimeInitialized, setRuntimeInitialized] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<AppCatalogItem | null>(null);
  const [customStackId, setCustomStackId] = useState<CustomStackPreset['id']>('oci');
  const [appName, setAppName] = useState('');
  const [namespace, setNamespace] = useState('apps');
  const [image, setImage] = useState('');
  const [port, setPort] = useState('3000');
  const [hostPort, setHostPort] = useState('8080');
  const [replicas, setReplicas] = useState('1');
  const [resourcePreset, setResourcePreset] = useState<ResourcePreset>('standard');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [extraEnv, setExtraEnv] = useState<DeployEnvEntry[]>([]);
  const [enableStorage, setEnableStorage] = useState(true);
  const [storageSize, setStorageSize] = useState('2Gi');
  const [mountPath, setMountPath] = useState('/data');
  const [imagePullSecret, setImagePullSecret] = useState('');
  const [healthCheckPath, setHealthCheckPath] = useState('');

  // Passo 3: Acesso Público HTTPS
  const [exposePublic, setExposePublic] = useState(false);
  const [ingressClass, setIngressClass] = useState('traefik');
  const [subdomain, setSubdomain] = useState('');
  const [customHostname, setCustomHostname] = useState('');
  const [createDnsCname, setCreateDnsCname] = useState(true);
  const [createHealthCheck, setCreateHealthCheck] = useState(true);
  const [protectWithAccess, setProtectWithAccess] = useState(false);
  const [accessEmailsText, setAccessEmailsText] = useState('');

  // Passo 4: Preview & Resultado
  const [showYamlPreview, setShowYamlPreview] = useState(false);
  const [launchResult, setLaunchResult] = useState<LaunchAppResponse | null>(null);

  // Dialog de Undeploy
  const [undeployTarget, setUndeployTarget] = useState<ManagedAppSummary | null>(null);
  const [undeployDeleteData, setUndeployDeleteData] = useState(false);
  const [undeployRemoveRoute, setUndeployRemoveRoute] = useState(true);

  // Seleciona automaticamente o melhor runtime disponível com base nas preferências globais
  useEffect(() => {
    if (!catalog || runtimeInitialized) return;
    const pref = prefs?.defaultDeployRuntime ?? 'auto';
    if (pref === 'docker' && catalog.runtimes.docker.available) {
      setRuntime('docker');
    } else if (pref === 'k3s' && catalog.runtimes.k3s.available) {
      setRuntime('k3s');
    } else if (catalog.runtimes.k3s.available) {
      setRuntime('k3s');
    } else if (catalog.runtimes.docker.available) {
      setRuntime('docker');
    }
    setRuntimeInitialized(true);
  }, [catalog, prefs?.defaultDeployRuntime, runtimeInitialized]);

  const categories = useMemo(() => {
    if (!catalog) return ['Todos'];
    const set = new Set(catalog.items.map((i) => i.category));
    return ['Todos', ...Array.from(set)];
  }, [catalog]);

  const filteredItems = useMemo(() => {
    if (!catalog) return [];
    const q = searchTerm.trim().toLowerCase();
    return catalog.items.filter((item) => {
      if (categoryFilter !== 'Todos' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.tagline.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.image.toLowerCase().includes(q)
      );
    });
  }, [catalog, categoryFilter, searchTerm]);

  const cfZone = catalog?.cloudflare.zoneName?.trim() ?? '';

  const resolvedHostname = useMemo(() => {
    if (!exposePublic) return '';
    if (cfZone && !customHostname.trim()) {
      const sub = slugifyName(subdomain || appName);
      return sub ? `${sub}.${cfZone}` : '';
    }
    return customHostname.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }, [exposePublic, cfZone, customHostname, subdomain, appName]);

  const applyCustomStackPreset = (preset: CustomStackPreset) => {
    setCustomStackId(preset.id);
    setImage(preset.image);
    setPort(String(preset.port));
    setHostPort(String(preset.port >= 1024 ? preset.port : 8080));
    setEnableStorage(preset.enableStorage);
    setMountPath(preset.mountPath);
    setResourcePreset(preset.resourcePreset);
    setHealthCheckPath(preset.healthCheckPath);
  };

  const applyTemplate = (item: AppCatalogItem) => {
    setSelectedTemplate(item);
    const defaultSlug = item.id === 'custom' ? 'meu-app' : item.id;
    setAppName(defaultSlug);
    setNamespace(item.defaultNamespace || 'apps');
    setImage(item.image);
    setPort(String(item.defaultPort));
    setHostPort(String(item.defaultPort >= 1024 ? item.defaultPort : 8080));
    setReplicas('1');
    setResourcePreset(item.defaultPreset);
    setCustomStackId('oci');
    setHealthCheckPath('');
    const initFields: Record<string, string> = {};
    for (const f of item.fields) {
      initFields[f.key] = f.defaultValue;
    }
    setFieldValues(initFields);
    setRevealedFields({});
    setExtraEnv([]);
    setEnableStorage(item.supportsStorage);
    setStorageSize(item.defaultStorageSize || '2Gi');
    setMountPath(item.mountPath || '/data');
    setImagePullSecret('');
    setExposePublic(item.allowPublicExpose && Boolean(catalog?.cloudflare.configured));
    setIngressClass(catalog?.runtimes.k3s.ingressClasses?.[0] || 'traefik');
    setSubdomain(defaultSlug);
    setCustomHostname('');
    setCreateDnsCname(true);
    setCreateHealthCheck(true);
    setProtectWithAccess(false);
    setAccessEmailsText(session?.email ?? '');
    setShowYamlPreview(false);
    setLaunchResult(null);
    setStep(2);
  };

  const buildRequestPayload = (): LaunchAppRequest => {
    const cleanName = slugifyName(appName);
    const parsedPort = Math.max(1, Math.min(65535, Number(port) || 80));
    const parsedHostPort = Math.max(1024, Math.min(65535, Number(hostPort) || 8080));
    const parsedReplicas = Math.max(1, Math.min(10, Number(replicas) || 1));
    const cleanHealthPath = healthCheckPath.trim();

    return {
      runtime,
      templateId: selectedTemplate?.id ?? 'custom',
      name: cleanName,
      namespace: slugifyName(namespace) || 'apps',
      image: image.trim(),
      port: parsedPort,
      ...(runtime === 'docker' ? { hostPort: parsedHostPort } : {}),
      replicas: parsedReplicas,
      resourcePreset,
      fields: fieldValues,
      extraEnv: extraEnv.filter((e) => e.key.trim().length > 0),
      enableStorage,
      storageSize,
      mountPath: mountPath.trim() || '/data',
      ...(imagePullSecret.trim() ? { imagePullSecret: imagePullSecret.trim() } : {}),
      ...(runtime === 'k3s' && cleanHealthPath.startsWith('/')
        ? { healthCheckPath: cleanHealthPath }
        : {}),
      ingressClass: ingressClass || 'traefik',
      exposePublic,
      ...(exposePublic && resolvedHostname ? { publicHostname: resolvedHostname } : {}),
      createDnsCname,
      createHealthCheck,
      protectWithAccess: Boolean(exposePublic && protectWithAccess),
      accessAllowedEmails: exposePublic && protectWithAccess ? parsedAccessEmails.emails : [],
    };
  };

  const previewMutation = useMutation({
    mutationFn: () => deployApi.preview(buildRequestPayload()),
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao gerar pré-visualização.');
    },
  });

  const launchMutation = useMutation({
    mutationFn: () => deployApi.launch(buildRequestPayload()),
    onSuccess: (res) => {
      setLaunchResult(res);
      void qc.invalidateQueries({ queryKey: queryKeys.deploy.managedApps });
      void qc.invalidateQueries({ queryKey: queryKeys.deploy.catalog });
      void qc.invalidateQueries({ queryKey: ['k8s'] });
      void qc.invalidateQueries({ queryKey: ['docker'] });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareAccessApps });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.healthChecks });
      toast.success(`Aplicativo "${res.name}" implantado com sucesso!`);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao implantar aplicativo.');
    },
  });

  const undeployMutation = useMutation({
    mutationFn: ({
      app,
      deleteData,
      unpublishRoute,
    }: {
      app: ManagedAppSummary;
      deleteData: boolean;
      unpublishRoute: boolean;
    }) => deployApi.undeploy(app.runtime, app.id, { deleteData, unpublishRoute }),
    onSuccess: (res, vars) => {
      setUndeployTarget(null);
      void qc.invalidateQueries({ queryKey: queryKeys.deploy.managedApps });
      void qc.invalidateQueries({ queryKey: queryKeys.deploy.catalog });
      void qc.invalidateQueries({ queryKey: ['k8s'] });
      void qc.invalidateQueries({ queryKey: ['docker'] });
      if (vars.unpublishRoute) {
        void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
        void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
      }
      toast.success(
        `"${vars.app.name}" removido (${res.removedResources.length} recurso(s) limpo(s)).`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao desinstalar aplicativo.');
    },
  });

  const handleGenerateSecret = async (fieldKey: string) => {
    try {
      const { secret } = await deployApi.generateSecret();
      setFieldValues((prev) => ({ ...prev, [fieldKey]: secret }));
      setRevealedFields((prev) => ({ ...prev, [fieldKey]: true }));
      toast.success('Senha criptográfica forte gerada!');
    } catch {
      toast.error('Erro ao gerar senha.');
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const canProceedStep2 =
    slugifyName(appName).length >= 2 &&
    image.trim().length >= 2 &&
    Number(port) >= 1 &&
    Number(port) <= 65535 &&
    (selectedTemplate?.fields ?? []).every(
      (f) => !f.required || f.autoGenerateSecret || Boolean((fieldValues[f.key] ?? '').trim()),
    );

  const parsedAccessEmails = useMemo(() => parseAccessEmails(accessEmailsText), [accessEmailsText]);
  const accessEmailsError =
    exposePublic && protectWithAccess
      ? parsedAccessEmails.invalid.length > 0
        ? `E-mail(s) inválido(s): ${parsedAccessEmails.invalid.slice(0, 3).join(', ')}`
        : parsedAccessEmails.emails.length === 0
          ? 'Informe ao menos um e-mail autorizado para ativar o Cloudflare Access.'
          : null
      : null;

  const canProceedStep3 = !exposePublic || (Boolean(resolvedHostname) && !accessEmailsError);

  return (
    <div>
      <PageHeader
        title="App Store & Deploy Guiado"
        description="Suba bancos, automações e aplicações web no Kubernetes (K3s) ou Docker Compose em poucos cliques — sem precisar escrever YAML."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void catalogQuery.refetch();
              void managedAppsQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="store" className="gap-1.5">
            <Store className="h-3.5 w-3.5" /> Catálogo & Novo App
          </TabsTrigger>
          <TabsTrigger value="managed" className="gap-1.5">
            <Rocket className="h-3.5 w-3.5" /> Meus Apps Gerenciados
            <Badge variant="secondary" className="ml-1 h-4 px-1.5 font-mono text-[10px]">
              {managedApps.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* ABA 1: ASSISTENTE GUIADO DE 4 PASSOS */}
        <TabsContent value="store" className="space-y-5">
          {catalogQuery.isError ? (
            <QueryErrorCard
              error={catalogQuery.error}
              title="Erro ao carregar catálogo de aplicativos"
              onRetry={() => void catalogQuery.refetch()}
              isRetrying={catalogQuery.isFetching}
            />
          ) : catalogQuery.isLoading || !catalog ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-36 w-full" />
              ))}
            </div>
          ) : (
            <>
              {/* Barra de Progresso dos 4 Passos */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { num: 1 as const, label: '1. Aplicativo & Motor' },
                  { num: 2 as const, label: '2. Configurar' },
                  { num: 3 as const, label: '3. Domínio HTTPS' },
                  { num: 4 as const, label: '4. Revisar & Subir' },
                ].map((s) => {
                  const active = step === s.num;
                  const done = step > s.num || Boolean(launchResult);
                  const clickable = s.num === 1 || (selectedTemplate && s.num <= step && !launchResult);
                  return (
                    <button
                      key={s.num}
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (clickable) setStep(s.num);
                      }}
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors',
                        active
                          ? 'border-primary bg-primary/10 text-primary'
                          : done
                            ? 'border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                            : 'bg-card text-muted-foreground',
                        clickable && 'cursor-pointer hover:border-primary/50',
                      )}
                    >
                      {done && !active ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border font-mono text-[10px]">
                          {s.num}
                        </span>
                      )}
                      <span className="truncate">{s.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* PASSO 1: ESCOLHER MOTOR + CATÁLOGO */}
              {step === 1 && (
                <div className="space-y-5">
                  {/* Seletor de Motor (K3s vs Docker) */}
                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-sm">Onde você quer rodar o aplicativo?</CardTitle>
                      <CardDescription className="text-xs">
                        O painel detecta automaticamente os motores instalados nesta VM e cuida de toda a infraestrutura.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={!catalog.runtimes.k3s.available}
                        onClick={() => setRuntime('k3s')}
                        className={cn(
                          'flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors',
                          runtime === 'k3s'
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'hover:bg-accent/40',
                          !catalog.runtimes.k3s.available && 'cursor-not-allowed opacity-50',
                        )}
                      >
                        <Layers className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">Kubernetes (K3s)</span>
                            <Badge
                              variant={catalog.runtimes.k3s.available ? 'success' : 'secondary'}
                              className="text-[10px]"
                            >
                              {catalog.runtimes.k3s.available ? 'Ativo' : 'Indisponível'}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Auto-recuperação, Ingress Traefik integrado com Cloudflare Tunnel, Secrets e PVCs nativos.
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={!catalog.runtimes.docker.available}
                        onClick={() => setRuntime('docker')}
                        className={cn(
                          'flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors',
                          runtime === 'docker'
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'hover:bg-accent/40',
                          !catalog.runtimes.docker.available && 'cursor-not-allowed opacity-55',
                        )}
                      >
                        <Container className="mt-0.5 h-5 w-5 shrink-0 text-sky-500" />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">Docker Compose</span>
                            <Badge
                              variant={catalog.runtimes.docker.available ? 'success' : 'secondary'}
                              className="text-[10px]"
                            >
                              {catalog.runtimes.docker.available ? 'Ativo' : 'Não instalado nesta VM'}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {catalog.runtimes.docker.available
                              ? 'Stacks Compose com .env 0600, bind seguro em 127.0.0.1 e limites de memória.'
                              : 'Ativado automaticamente em qualquer VM com Docker Engine. Nesta VM, use Kubernetes (K3s).'}
                          </p>
                        </div>
                      </button>
                    </CardContent>
                  </Card>

                  {/* Filtros do Catálogo */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap gap-1.5">
                      {categories.map((cat) => (
                        <Button
                          key={cat}
                          type="button"
                          size="sm"
                          variant={categoryFilter === cat ? 'default' : 'outline'}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setCategoryFilter(cat)}
                        >
                          {cat}
                        </Button>
                      ))}
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Buscar aplicativo..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="h-8 pl-8 text-xs"
                      />
                    </div>
                  </div>

                  {/* Grade da App Store */}
                  <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredItems.map((item) => (
                      <Card
                        key={item.id}
                        className="flex flex-col justify-between transition-colors hover:border-primary/50"
                      >
                        <CardHeader className="pb-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-primary/10 text-primary">
                                {item.id === 'custom' ? (
                                  <Sparkles className="h-4 w-4" />
                                ) : (
                                  <Box className="h-4 w-4" />
                                )}
                              </div>
                              <div>
                                <CardTitle className="text-sm">{item.name}</CardTitle>
                                <Badge variant="outline" className="mt-0.5 text-[10px]">
                                  {item.category}
                                </Badge>
                              </div>
                            </div>
                            {item.allowPublicExpose ? (
                              <Badge variant="success" className="shrink-0 text-[10px]">
                                HTTPS 1-Clique
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="shrink-0 text-[10px]">
                                Interno
                              </Badge>
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="flex flex-1 flex-col justify-between space-y-3 pt-1">
                          <div className="space-y-1.5">
                            <p className="text-xs font-medium text-foreground">{item.tagline}</p>
                            <p className="text-[11px] leading-relaxed text-muted-foreground">
                              {item.description}
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2 border-t pt-3">
                            <span className="truncate font-mono text-[10px] text-muted-foreground">
                              {item.id === 'custom' ? 'Qualquer imagem OCI (selecionável)' : item.image}
                            </span>
                            <Button
                              size="sm"
                              className="h-7 shrink-0 text-xs"
                              disabled={
                                !catalog.runtimes.k3s.available && !catalog.runtimes.docker.available
                              }
                              onClick={() => applyTemplate(item)}
                            >
                              Instalar <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              )}

              {/* PASSO 2: CONFIGURAÇÃO SIMPLES */}
              {step === 2 && selectedTemplate && (
                <Card>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle className="flex items-center gap-2 text-base">
                          <Box className="h-4 w-4 text-primary" />
                          Configurar {selectedTemplate.name}
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Preencha apenas o essencial — senhas vazias são geradas com criptografia forte automaticamente.
                        </CardDescription>
                      </div>
                      <Badge variant="outline" className="font-mono text-xs">
                        Motor: {runtime === 'k3s' ? 'Kubernetes (K3s)' : 'Docker Compose'}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-5 text-xs">
                    {/* Seletor de Stack / Servidor para Aplicação Personalizada */}
                    {selectedTemplate.id === 'custom' && (
                      <div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
                        <div>
                          <span className="font-semibold text-foreground">
                            Tipo de Aplicação / Servidor (Selecionável)
                          </span>
                          <p className="text-[11px] text-muted-foreground">
                            Use sua própria imagem Docker Hub/GHCR (como Node/API/Next) ou escolha um servidor web pronto (Nginx, Caddy, Python, Go). Todos os campos continuam editáveis.
                          </p>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {CUSTOM_STACK_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => applyCustomStackPreset(preset)}
                              className={cn(
                                'cursor-pointer rounded-lg border p-2.5 text-left transition-colors',
                                customStackId === preset.id
                                  ? 'border-primary bg-primary/10 ring-1 ring-primary'
                                  : 'bg-background/60 hover:bg-accent/40',
                              )}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-semibold text-foreground">{preset.label}</span>
                                <Badge variant="outline" className="font-mono text-[10px]">
                                  :{preset.port}
                                </Badge>
                              </div>
                              <p className="mt-1 text-[11px] text-muted-foreground">{preset.subtitle}</p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Identidade & Imagem */}
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div className="space-y-1">
                        <label htmlFor="deploy-name" className="font-medium text-foreground">
                          Nome do Aplicativo
                        </label>
                        <Input
                          id="deploy-name"
                          value={appName}
                          onChange={(e) => {
                            setAppName(e.target.value);
                            if (!subdomain || subdomain === slugifyName(appName)) {
                              setSubdomain(slugifyName(e.target.value));
                            }
                          }}
                          placeholder="ex: meu-n8n"
                          className="font-mono text-xs"
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Slug gerado: <code className="text-foreground">{slugifyName(appName) || '—'}</code>
                        </p>
                      </div>

                      {runtime === 'k3s' ? (
                        <div className="space-y-1">
                          <label htmlFor="deploy-ns" className="font-medium text-foreground">
                            Projeto / Namespace K3s
                          </label>
                          <Input
                            id="deploy-ns"
                            list="k3s-ns-suggestions"
                            value={namespace}
                            onChange={(e) => setNamespace(e.target.value)}
                            placeholder="apps"
                            className="font-mono text-xs"
                          />
                          <datalist id="k3s-ns-suggestions">
                            {catalog.runtimes.k3s.namespaces.map((n) => (
                              <option key={n} value={n} />
                            ))}
                          </datalist>
                          <p className="text-[11px] text-muted-foreground">
                            Se o namespace ainda não existir, ele será criado automaticamente.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <label htmlFor="deploy-host-port" className="font-medium text-foreground">
                            Porta Local na VM (127.0.0.1)
                          </label>
                          <Input
                            id="deploy-host-port"
                            type="number"
                            min={1024}
                            max={65535}
                            value={hostPort}
                            onChange={(e) => setHostPort(e.target.value)}
                            className="font-mono text-xs"
                          />
                          <p className="text-[11px] text-muted-foreground">
                            Vinculada apenas a localhost para proteção contra acesso externo direto.
                          </p>
                        </div>
                      )}

                      <div className="space-y-1">
                        <label htmlFor="deploy-image" className="font-medium text-foreground">
                          Imagem do Container (OCI)
                        </label>
                        <Input
                          id="deploy-image"
                          value={image}
                          onChange={(e) => setImage(e.target.value)}
                          placeholder={
                            selectedTemplate.id === 'custom'
                              ? (CUSTOM_STACK_PRESETS.find((p) => p.id === customStackId)?.imagePlaceholder ??
                                'usuario/minha-api:latest')
                              : 'ghcr.io/usuario/app:latest'
                          }
                          className="font-mono text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="deploy-port" className="font-medium text-foreground">
                          Porta Interna do App
                        </label>
                        <Input
                          id="deploy-port"
                          type="number"
                          min={1}
                          max={65535}
                          value={port}
                          onChange={(e) => setPort(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </div>

                      {runtime === 'k3s' && (
                        <>
                          <div className="space-y-1">
                            <label htmlFor="deploy-replicas" className="font-medium text-foreground">
                              Réplicas (Instâncias)
                            </label>
                            <Input
                              id="deploy-replicas"
                              type="number"
                              min={1}
                              max={10}
                              value={replicas}
                              onChange={(e) => setReplicas(e.target.value)}
                              className="font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="deploy-pullsec" className="font-medium text-foreground">
                              ImagePullSecret (opcional)
                            </label>
                            <Input
                              id="deploy-pullsec"
                              value={imagePullSecret}
                              onChange={(e) => setImagePullSecret(e.target.value)}
                              placeholder="Para registries privados (ex: ghcr-secret)"
                              className="font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-2 lg:col-span-3">
                            <label htmlFor="deploy-healthpath" className="font-medium text-foreground">
                              Rota de Health-Check HTTP (opcional)
                            </label>
                            <Input
                              id="deploy-healthpath"
                              value={healthCheckPath}
                              onChange={(e) => setHealthCheckPath(e.target.value)}
                              placeholder="Ex: /health ou /api/health (se vazio, usa verificação TCP na porta do app)"
                              className="font-mono text-xs"
                            />
                          </div>
                        </>
                      )}
                    </div>

                    {/* Perfil de Recursos */}
                    <div className="space-y-2">
                      <span className="font-medium text-foreground">Tamanho / Recursos (CPU & RAM)</span>
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        {PRESET_CARDS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setResourcePreset(p.id)}
                            className={cn(
                              'rounded-lg border p-3 text-left transition-colors cursor-pointer',
                              resourcePreset === p.id
                                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                : 'hover:bg-accent/40',
                            )}
                          >
                            <div className="font-semibold text-foreground">{p.title}</div>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">{p.subtitle}</p>
                            <div className="mt-2 font-mono text-[10px] text-primary">{p.specs}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Campos Específicos do Template */}
                    {selectedTemplate.fields.length > 0 && (
                      <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
                        <div className="flex items-center gap-2 font-semibold text-foreground">
                          <KeyRound className="h-3.5 w-3.5 text-primary" />
                          Credenciais & Parâmetros de {selectedTemplate.name}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {selectedTemplate.fields.map((field) => {
                            const val = fieldValues[field.key] ?? '';
                            const isRevealed = Boolean(revealedFields[field.key]);
                            return (
                              <div key={field.key} className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <label className="font-medium text-foreground">
                                    {field.label}
                                    {field.required && !field.autoGenerateSecret && (
                                      <span className="ml-0.5 text-destructive">*</span>
                                    )}
                                  </label>
                                  {field.isSecret && (
                                    <button
                                      type="button"
                                      onClick={() => void handleGenerateSecret(field.key)}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
                                    >
                                      <Wand2 className="h-3 w-3" /> Gerar senha forte
                                    </button>
                                  )}
                                </div>

                                {field.kind === 'select' && field.options ? (
                                  <select
                                    value={val}
                                    onChange={(e) =>
                                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                                    }
                                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                                  >
                                    {field.options.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <div className="relative">
                                    <Input
                                      type={field.kind === 'password' && !isRevealed ? 'password' : 'text'}
                                      value={val}
                                      onChange={(e) =>
                                        setFieldValues((prev) => ({
                                          ...prev,
                                          [field.key]: e.target.value,
                                        }))
                                      }
                                      placeholder={field.placeholder}
                                      className={cn('font-mono text-xs', field.kind === 'password' && 'pr-9')}
                                    />
                                    {field.kind === 'password' && (
                                      <button
                                        type="button"
                                        tabIndex={-1}
                                        onClick={() =>
                                          setRevealedFields((prev) => ({
                                            ...prev,
                                            [field.key]: !prev[field.key],
                                          }))
                                        }
                                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                                        aria-label={isRevealed ? 'Ocultar' : 'Mostrar'}
                                      >
                                        {isRevealed ? (
                                          <EyeOff className="h-3.5 w-3.5" />
                                        ) : (
                                          <Eye className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                )}
                                <p className="text-[11px] text-muted-foreground">{field.description}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Armazenamento Persistente */}
                    <div className="space-y-3 rounded-lg border p-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <HardDrive className="h-4 w-4 text-primary" />
                          <div>
                            <p className="font-semibold text-foreground">Salvar Dados em Disco (Volume Persistente)</p>
                            <p className="text-[11px] text-muted-foreground">
                              Mantém arquivos, configurações e bancos intactos mesmo ao atualizar ou reiniciar o app.
                            </p>
                          </div>
                        </div>
                        <Switch checked={enableStorage} onCheckedChange={setEnableStorage} />
                      </div>
                      {enableStorage && (
                        <div className="grid gap-3 pt-1 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="text-[11px] text-muted-foreground">Tamanho do Disco (PVC)</label>
                            <select
                              value={storageSize}
                              onChange={(e) => setStorageSize(e.target.value)}
                              className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs"
                            >
                              {STORAGE_SIZES.map((sz) => (
                                <option key={sz} value={sz}>
                                  {sz}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] text-muted-foreground">Pasta dentro do Container</label>
                            <Input
                              value={mountPath}
                              onChange={(e) => setMountPath(e.target.value)}
                              placeholder="/data"
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Variáveis de Ambiente Extras */}
                    <div className="space-y-2.5 rounded-lg border p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-foreground">Variáveis de Ambiente & Secrets Extras (Opcional)</p>
                          <p className="text-[11px] text-muted-foreground">
                            Marque "Segredo" para guardar valores sensíveis em Kubernetes Secret ou arquivo .env 0600.
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() =>
                            setExtraEnv((prev) => [...prev, { key: '', value: '', isSecret: false }])
                          }
                        >
                          <Plus className="h-3.5 w-3.5" /> Adicionar variável
                        </Button>
                      </div>

                      {extraEnv.map((row, idx) => (
                        <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto_auto] sm:items-center">
                          <Input
                            placeholder="NOME_VARIAVEL"
                            value={row.key}
                            onChange={(e) =>
                              setExtraEnv((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)),
                              )
                            }
                            className="h-8 font-mono text-xs"
                          />
                          <Input
                            type={row.isSecret ? 'password' : 'text'}
                            placeholder="valor"
                            value={row.value}
                            onChange={(e) =>
                              setExtraEnv((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                              )
                            }
                            className="h-8 font-mono text-xs"
                          />
                          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                            <Switch
                              checked={row.isSecret}
                              onCheckedChange={(checked) =>
                                setExtraEnv((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, isSecret: checked } : r)),
                                )
                              }
                            />
                            Segredo
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            aria-label="Remover variável"
                            onClick={() => setExtraEnv((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <Button type="button" variant="outline" onClick={() => setStep(1)}>
                        <ArrowLeft className="h-4 w-4" /> Voltar ao Catálogo
                      </Button>
                      <Button type="button" disabled={!canProceedStep2} onClick={() => setStep(3)}>
                        Próximo: Domínio HTTPS <ArrowRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* PASSO 3: PUBLICAÇÃO HTTPS EM 1 CLIQUE */}
              {step === 3 && selectedTemplate && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Globe className="h-4 w-4 text-primary" />
                      Acesso Público pela Internet (HTTPS Automático)
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Publique seu aplicativo com certificado SSL/HTTPS via Cloudflare Tunnel + DNS sem abrir portas no firewall.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 text-xs">
                    {!selectedTemplate.allowPublicExpose && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          <strong>Recomendação de segurança:</strong> {selectedTemplate.name} é um banco de dados / cache e normalmente deve ficar <strong>privado (interno)</strong>, acessível apenas por outras aplicações na VM.
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-3 rounded-lg border p-3.5">
                      <div>
                        <p className="font-semibold text-foreground">
                          Publicar com URL HTTPS ({runtime === 'k3s'
                            ? `Cloudflare + ${INGRESS_LABELS[ingressClass]?.title ?? ingressClass}`
                            : 'Cloudflare Tunnel'})
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {runtime === 'k3s'
                            ? 'Cria rota no controlador selecionado (Traefik, NGINX ou Túnel Direto) e registro CNAME proxied automaticamente.'
                            : 'Publica a porta local do container via Cloudflare Tunnel e cria registro CNAME proxied automaticamente.'}
                        </p>
                      </div>
                      <Switch checked={exposePublic} onCheckedChange={setExposePublic} />
                    </div>

                    {exposePublic && (
                      <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
                        {runtime === 'k3s' && (
                          <div className="space-y-2">
                            <span className="font-medium text-foreground">
                              Controlador de Rota / Proxy Reverso (Ingress)
                            </span>
                            <div className="grid gap-2 sm:grid-cols-3">
                              {Array.from(
                                new Set([
                                  ...(catalog.runtimes.k3s.ingressClasses ?? ['traefik']),
                                  'traefik',
                                  'nginx',
                                  'direct',
                                ]),
                              ).map((cls) => {
                                const detected = (catalog.runtimes.k3s.ingressClasses ?? []).includes(cls);
                                const info = INGRESS_LABELS[cls] ?? {
                                  title: `Ingress: ${cls}`,
                                  subtitle: `Gera Ingress com ingressClassName: ${cls}`,
                                };
                                return (
                                  <button
                                    key={cls}
                                    type="button"
                                    onClick={() => setIngressClass(cls)}
                                    className={cn(
                                      'cursor-pointer rounded-lg border p-2.5 text-left transition-colors',
                                      ingressClass === cls
                                        ? 'border-primary bg-primary/10 ring-1 ring-primary'
                                        : 'bg-background/70 hover:bg-accent/40',
                                    )}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1">
                                      <span className="font-semibold text-foreground">{info.title}</span>
                                      {detected && (
                                        <Badge variant="success" className="text-[10px]">
                                          Ativo no K3s
                                        </Badge>
                                      )}
                                    </div>
                                    <p className="mt-1 text-[11px] text-muted-foreground">{info.subtitle}</p>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {!catalog.cloudflare.configured && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
                            <span>
                              A API Cloudflare ainda não está configurada. O Ingress K3s será criado, e você poderá publicar a rota depois.
                            </span>
                            <Link to="/domains" className="font-semibold underline">
                              Configurar Cloudflare →
                            </Link>
                          </div>
                        )}

                        {cfZone ? (
                          <div className="space-y-1.5">
                            <label htmlFor="deploy-subdomain" className="font-medium text-foreground">
                              Subdomínio Público
                            </label>
                            <div className="flex items-center">
                              <Input
                                id="deploy-subdomain"
                                value={subdomain}
                                onChange={(e) => {
                                  setSubdomain(e.target.value);
                                  setCustomHostname('');
                                }}
                                placeholder={slugifyName(appName) || 'meu-app'}
                                className="rounded-r-none font-mono text-xs"
                              />
                              <span className="inline-flex h-9 items-center rounded-r-md border border-l-0 bg-muted px-3 font-mono text-xs text-muted-foreground">
                                .{cfZone}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <label htmlFor="deploy-fullhost" className="font-medium text-foreground">
                              Domínio Completo
                            </label>
                            <Input
                              id="deploy-fullhost"
                              value={customHostname}
                              onChange={(e) => setCustomHostname(e.target.value)}
                              placeholder="app.seudominio.com"
                              className="font-mono text-xs"
                            />
                          </div>
                        )}

                        {resolvedHostname && (
                          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 font-mono text-xs text-emerald-700 dark:text-emerald-300">
                            URL final: <strong>https://{resolvedHostname}</strong>
                          </div>
                        )}

                        <div className="space-y-2.5 pt-1">
                          <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <span>Criar registro DNS CNAME proxied automaticamente</span>
                            <Switch checked={createDnsCname} onCheckedChange={setCreateDnsCname} />
                          </label>
                          <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <span>Adicionar ao Monitoramento SLA (Health-Check automático)</span>
                            <Switch checked={createHealthCheck} onCheckedChange={setCreateHealthCheck} />
                          </label>
                          <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <div>
                              <span className="font-medium text-foreground">
                                Proteger com login Cloudflare Access (Zero Trust)
                              </span>
                              <p className="text-[11px] text-muted-foreground">
                                Exige autenticação por e-mail na borda da Cloudflare antes de abrir o app.
                              </p>
                            </div>
                            <Switch checked={protectWithAccess} onCheckedChange={setProtectWithAccess} />
                          </label>
                          {protectWithAccess && (
                            <div className="space-y-1 rounded-md border bg-background/60 p-2.5">
                              <label className="text-[11px] font-medium text-muted-foreground">
                                E-mails autorizados no Access (separados por vírgula)
                              </label>
                              <Input
                                value={accessEmailsText}
                                onChange={(e) => setAccessEmailsText(e.target.value)}
                                placeholder="admin@exemplo.com, equipe@exemplo.com"
                                className="h-8 font-mono text-xs"
                                aria-invalid={Boolean(accessEmailsError)}
                              />
                              {accessEmailsError && (
                                <p className="text-[11px] text-rose-500">{accessEmailsError}</p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <Button type="button" variant="outline" onClick={() => setStep(2)}>
                        <ArrowLeft className="h-4 w-4" /> Voltar
                      </Button>
                      <Button type="button" disabled={!canProceedStep3} onClick={() => setStep(4)}>
                        Revisar e Implantar <ArrowRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* PASSO 4: REVISÃO, PREVIEW OPCIONAL E RESULTADO */}
              {step === 4 && selectedTemplate && (
                <div className="space-y-4">
                  {!launchResult ? (
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-base">
                          <Rocket className="h-4 w-4 text-primary" />
                          Revisão Final — Pronto para Implantar
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Confira o resumo abaixo. Ao confirmar com seu PIN, o painel executará cada etapa automaticamente.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4 text-xs">
                        <div className="grid gap-3 rounded-lg border bg-muted/25 p-4 sm:grid-cols-2">
                          <div>
                            <span className="text-muted-foreground">Aplicativo</span>
                            <p className="font-semibold text-foreground">
                              {selectedTemplate.name}{' '}
                              <span className="font-mono text-primary">({slugifyName(appName)})</span>
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Motor & Destino</span>
                            <p className="font-mono font-medium text-foreground">
                              {runtime === 'k3s'
                                ? `Kubernetes (K3s) · namespace/${slugifyName(namespace) || 'apps'}`
                                : `Docker Compose · 127.0.0.1:${hostPort}`}
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Imagem</span>
                            <p className="truncate font-mono text-foreground">{image}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Recursos</span>
                            <p className="font-medium text-foreground">
                              {PRESET_CARDS.find((p) => p.id === resourcePreset)?.title} (
                              {PRESET_CARDS.find((p) => p.id === resourcePreset)?.specs})
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Armazenamento</span>
                            <p className="font-medium text-foreground">
                              {enableStorage
                                ? `Persistente (${storageSize} em ${mountPath})`
                                : 'Sem volume persistente'}
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Acesso Público HTTPS</span>
                            <p className="font-mono font-medium text-foreground">
                              {exposePublic && resolvedHostname
                                ? `https://${resolvedHostname}`
                                : 'Privado (apenas rede interna)'}
                            </p>
                            {exposePublic && runtime === 'k3s' && (
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Proxy: {INGRESS_LABELS[ingressClass]?.title ?? ingressClass}
                                {healthCheckPath.trim() ? ` · Probe HTTP ${healthCheckPath.trim()}` : ''}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Preview YAML / Compose opcional */}
                        <div className="space-y-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={previewMutation.isPending}
                            onClick={() => {
                              if (!showYamlPreview) {
                                previewMutation.mutate();
                              }
                              setShowYamlPreview((v) => !v);
                            }}
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            {showYamlPreview
                              ? 'Ocultar arquivos gerados'
                              : 'Pré-visualizar YAML / Compose gerado (Avançado)'}
                          </Button>

                          {showYamlPreview && (
                            <div className="space-y-2">
                              {previewMutation.isPending ? (
                                <Skeleton className="h-40 w-full" />
                              ) : previewMutation.data ? (
                                <>
                                  {previewMutation.data.warnings.map((w, i) => (
                                    <div
                                      key={i}
                                      className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300"
                                    >
                                      {w}
                                    </div>
                                  ))}
                                  {previewMutation.data.files.map((f) => (
                                    <div key={f.filename} className="space-y-1">
                                      <div className="font-mono text-[11px] font-semibold text-muted-foreground">
                                        {f.filename}
                                      </div>
                                      <pre className="max-h-72 overflow-auto rounded-lg border bg-zinc-950 p-3 font-mono text-[11px] text-zinc-200">
                                        {f.content}
                                      </pre>
                                    </div>
                                  ))}
                                </>
                              ) : null}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                          <Button type="button" variant="outline" onClick={() => setStep(3)}>
                            <ArrowLeft className="h-4 w-4" /> Voltar
                          </Button>
                          <Button
                            type="button"
                            disabled={launchMutation.isPending}
                            onClick={() => launchMutation.mutate()}
                          >
                            <Rocket className="h-4 w-4" />
                            {launchMutation.isPending ? 'Implantando...' : 'Implantar Aplicativo (PIN)'}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ) : (
                    /* RESULTADO PÓS-DEPLOY */
                    <Card className="border-emerald-500/40">
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-5 w-5" />
                          Aplicativo "{launchResult.name}" Implantado!
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Abaixo está o resumo de cada etapa executada e eventuais credenciais geradas automaticamente.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4 text-xs">
                        {/* Checklist das Etapas */}
                        <div className="space-y-2">
                          {launchResult.steps.map((s, idx) => (
                            <div
                              key={idx}
                              className="flex items-start gap-2.5 rounded-lg border bg-muted/20 px-3 py-2"
                            >
                              {s.status === 'ok' ? (
                                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                              ) : s.status === 'error' ? (
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                              ) : s.status === 'warning' ? (
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                              ) : (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                              )}
                              <div className="min-w-0">
                                <p className="font-semibold text-foreground">{s.step}</p>
                                <p className="text-muted-foreground">{s.message}</p>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Credenciais Geradas (exibidas apenas 1 vez!) */}
                        {launchResult.generatedCredentials.length > 0 && (
                          <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5">
                            <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300">
                              <KeyRound className="h-4 w-4" />
                              Credenciais Geradas Automaticamente (salve agora — exibidas apenas uma vez)
                            </div>
                            <div className="space-y-2">
                              {launchResult.generatedCredentials.map((cred) => (
                                <div
                                  key={cred.key}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/80 px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <p className="text-[11px] text-muted-foreground">
                                      {cred.label} (<code className="text-foreground">{cred.key}</code>)
                                    </p>
                                    <code className="block break-all font-mono text-xs font-semibold text-foreground">
                                      {cred.value}
                                    </code>
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 shrink-0 text-xs"
                                    onClick={() => void copyText(cred.value, cred.key)}
                                  >
                                    <Copy className="h-3 w-3" /> Copiar
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {launchResult.notes.length > 0 && (
                          <div className="space-y-1 rounded-lg border bg-muted/30 px-3 py-2 font-mono text-[11px] text-muted-foreground">
                            {launchResult.notes.map((n, i) => (
                              <div key={i}>{n}</div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-2">
                          {launchResult.publicUrl && (
                            <Button asChild size="sm">
                              <a href={launchResult.publicUrl} target="_blank" rel="noreferrer">
                                <ExternalLink className="h-3.5 w-3.5" /> Abrir {launchResult.publicUrl}
                              </a>
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setActiveTab('managed');
                              setLaunchResult(null);
                              setStep(1);
                            }}
                          >
                            Ver Meus Apps Gerenciados
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setLaunchResult(null);
                              setSelectedTemplate(null);
                              setStep(1);
                            }}
                          >
                            Subir outro aplicativo
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}
            </>
          )}
        </TabsContent>

        {/* ABA 2: MEUS APPS GERENCIADOS */}
        <TabsContent value="managed">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Aplicações Implantadas pela App Store</CardTitle>
              <CardDescription className="text-xs">
                Gerencie todos os apps criados pelo assistente (K3s e Docker Compose) com acesso rápido à URL e remoção segura.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {managedAppsQuery.isError ? (
                <QueryErrorCard
                  error={managedAppsQuery.error}
                  title="Erro ao listar aplicativos gerenciados"
                  onRetry={() => void managedAppsQuery.refetch()}
                  isRetrying={managedAppsQuery.isFetching}
                />
              ) : managedAppsQuery.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : managedApps.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                  <Store className="h-8 w-8 text-muted-foreground/60" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Nenhum app implantado pela App Store ainda</p>
                    <p className="text-xs text-muted-foreground">
                      Use a aba "Catálogo & Novo App" para subir bancos, automações ou containers em menos de 1 minuto.
                    </p>
                  </div>
                  <Button size="sm" onClick={() => setActiveTab('store')}>
                    <Plus className="h-4 w-4" /> Implantar primeiro aplicativo
                  </Button>
                </div>
              ) : (
                <div className="divide-y rounded-lg border">
                  {managedApps.map((app) => (
                    <div
                      key={`${app.runtime}:${app.id}`}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{app.name}</span>
                          <Badge variant="outline" className="font-mono text-[10px] uppercase">
                            {app.runtime}
                          </Badge>
                          <Badge
                            variant={
                              app.status === 'running'
                                ? 'success'
                                : app.status === 'degraded'
                                  ? 'warning'
                                  : 'secondary'
                            }
                            className="text-[10px]"
                          >
                            {app.status === 'running'
                              ? `Ativo (${app.replicasReady}/${app.replicasDesired})`
                              : app.status === 'degraded'
                                ? `Iniciando (${app.replicasReady}/${app.replicasDesired})`
                                : 'Parado'}
                          </Badge>
                          {app.namespace && (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ns/{app.namespace}
                            </span>
                          )}
                          {app.hasStorage && (
                            <Badge variant="secondary" className="text-[10px]">
                              Com Disco
                            </Badge>
                          )}
                        </div>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {app.image}
                        </p>
                        {app.publicUrl && (
                          <a
                            href={app.publicUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" /> {app.publicUrl}
                          </a>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                          <Link
                            to={
                              app.runtime === 'k3s'
                                ? '/k8s/workloads'
                                : '/docker/stacks'
                            }
                          >
                            Logs & Controle
                          </Link>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            setUndeployTarget(app);
                            setUndeployDeleteData(false);
                            setUndeployRemoveRoute(Boolean(app.publicUrl));
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Desinstalar
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog de Confirmação de Desinstalação Segura */}
      <Dialog
        open={Boolean(undeployTarget)}
        onOpenChange={(open) => {
          if (!open) setUndeployTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desinstalar "{undeployTarget?.name}"?</DialogTitle>
            <DialogDescription className="text-xs">
              Os containers, Services, Secrets e Ingress do aplicativo serão removidos. Escolha abaixo o que fazer com a rota pública e os dados salvos em disco.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            {undeployTarget?.publicUrl && (
              <label className="flex items-center justify-between gap-3 rounded-lg border p-3 cursor-pointer">
                <div>
                  <p className="font-medium text-foreground">Remover rota Cloudflare e DNS CNAME</p>
                  <p className="font-mono text-[11px] text-muted-foreground">{undeployTarget.publicUrl}</p>
                </div>
                <Switch checked={undeployRemoveRoute} onCheckedChange={setUndeployRemoveRoute} />
              </label>
            )}

            <label className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 cursor-pointer">
              <div>
                <p className="font-medium text-rose-600 dark:text-rose-400">
                  Apagar dados persistentes (PVC / Volumes)
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Desmarcado por padrão para evitar perda acidental de bancos ou uploads.
                </p>
              </div>
              <Switch checked={undeployDeleteData} onCheckedChange={setUndeployDeleteData} />
            </label>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={undeployMutation.isPending}
              onClick={() => setUndeployTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!undeployTarget || undeployMutation.isPending}
              onClick={() => {
                if (undeployTarget) {
                  undeployMutation.mutate({
                    app: undeployTarget,
                    deleteData: undeployDeleteData,
                    unpublishRoute: undeployRemoveRoute,
                  });
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {undeployMutation.isPending ? 'Removendo...' : 'Confirmar Desinstalação (PIN)'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
