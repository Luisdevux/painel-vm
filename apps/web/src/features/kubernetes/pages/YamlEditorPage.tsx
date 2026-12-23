import { useEffect, useMemo, useRef, useState } from 'react';
import { yaml as yamlLang } from '@codemirror/lang-yaml';
import { oneDark } from '@codemirror/theme-one-dark';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CodeMirror from '@uiw/react-codemirror';
import {
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  GitCompareArrows,
  Play,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { ApplyYamlResult, K8sYamlDiffResponse, K8sYamlQuery } from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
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
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { triggerBlobDownload } from '@/core/utils/download';
import { computeLcsLineDiff } from '@/core/utils/diff';
import { k8sApi } from '../api/k8s.api';
import { useStartWorkload } from '../start/StartWorkloadProvider';

const RESOURCE_KINDS: K8sYamlQuery['kind'][] = [
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'CronJob',
  'Service',
  'Ingress',
  'ConfigMap',
  'PersistentVolumeClaim',
];

const STARTER_TEMPLATES = {
  deployment: {
    label: 'Deployment',
    yaml: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: app-exemplo
  namespace: default
  labels:
    app: app-exemplo
spec:
  replicas: 1
  selector:
    matchLabels:
      app: app-exemplo
  template:
    metadata:
      labels:
        app: app-exemplo
    spec:
      containers:
        - name: app
          image: nginx:alpine
          ports:
            - containerPort: 80
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              cpu: 250m
              memory: 256Mi
`,
  },
  service: {
    label: 'Service',
    yaml: `apiVersion: v1
kind: Service
metadata:
  name: app-exemplo-svc
  namespace: default
spec:
  type: ClusterIP
  selector:
    app: app-exemplo
  ports:
    - name: http
      port: 80
      targetPort: 80
`,
  },
  ingress: {
    label: 'Ingress',
    yaml: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: app-exemplo-ingress
  namespace: default
spec:
  ingressClassName: traefik
  rules:
    - host: app.seudominio.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: app-exemplo-svc
                port:
                  number: 80
`,
  },
  configmap: {
    label: 'ConfigMap',
    yaml: `apiVersion: v1
kind: ConfigMap
metadata:
  name: app-exemplo-config
  namespace: default
data:
  APP_MODE: production
  LOG_LEVEL: info
`,
  },
} as const;

const YAML_EDITOR_EXTENSIONS = [yamlLang()];

export function YamlEditorPage() {
  const qc = useQueryClient();
  const { theme } = useTheme();
  const { checkApplied } = useStartWorkload();
  const [searchParams, setSearchParams] = useSearchParams();
  const lastLoadedQueryKeyRef = useRef<string | null>(null);

  const initialKind = RESOURCE_KINDS.includes(searchParams.get('kind') as K8sYamlQuery['kind'])
    ? (searchParams.get('kind') as K8sYamlQuery['kind'])
    : 'Deployment';

  const [kind, setKind] = useState<K8sYamlQuery['kind']>(initialKind);
  const [namespace, setNamespace] = useState<string>(searchParams.get('namespace') || 'default');
  const [resourceName, setResourceName] = useState<string>(searchParams.get('name') || '');
  const [yamlText, setYamlText] = useState<string>(STARTER_TEMPLATES.deployment.yaml);
  const [lastResult, setLastResult] = useState<ApplyYamlResult | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [diffResult, setDiffResult] = useState<K8sYamlDiffResponse | null>(null);

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
  });

  const workloadsQuery = useQuery({
    queryKey: queryKeys.k8s.workloads(namespace),
    queryFn: () => k8sApi.getWorkloads(namespace),
    enabled: ['Deployment', 'StatefulSet', 'DaemonSet', 'CronJob'].includes(kind) && Boolean(namespace),
  });

  const servicesQuery = useQuery({
    queryKey: queryKeys.k8s.services(namespace),
    queryFn: () => k8sApi.getServices(namespace),
    enabled: kind === 'Service' && Boolean(namespace),
  });

  const ingressesQuery = useQuery({
    queryKey: queryKeys.k8s.ingresses(namespace),
    queryFn: () => k8sApi.getIngresses(namespace),
    enabled: kind === 'Ingress' && Boolean(namespace),
  });

  const configMapsQuery = useQuery({
    queryKey: queryKeys.k8s.configMaps(namespace),
    queryFn: () => k8sApi.getConfigMaps(namespace),
    enabled: kind === 'ConfigMap' && Boolean(namespace),
  });

  const pvcsQuery = useQuery({
    queryKey: queryKeys.k8s.pvcs(namespace),
    queryFn: () => k8sApi.getPvcs(namespace),
    enabled: kind === 'PersistentVolumeClaim' && Boolean(namespace),
  });

  const availableNames = useMemo(() => {
    switch (kind) {
      case 'Deployment':
        return (workloadsQuery.data ?? []).filter((w) => w.kind === 'deployment').map((w) => w.name);
      case 'StatefulSet':
        return (workloadsQuery.data ?? []).filter((w) => w.kind === 'statefulset').map((w) => w.name);
      case 'DaemonSet':
        return (workloadsQuery.data ?? []).filter((w) => w.kind === 'daemonset').map((w) => w.name);
      case 'CronJob':
        return (workloadsQuery.data ?? []).filter((w) => w.kind === 'cronjob').map((w) => w.name);
      case 'Service':
        return (servicesQuery.data ?? []).map((s) => s.name);
      case 'Ingress':
        return (ingressesQuery.data ?? []).map((i) => i.name);
      case 'ConfigMap':
        return (configMapsQuery.data ?? []).map((c) => c.name);
      case 'PersistentVolumeClaim':
        return (pvcsQuery.data ?? []).map((p) => p.name);
    }
  }, [
    kind,
    workloadsQuery.data,
    servicesQuery.data,
    ingressesQuery.data,
    configMapsQuery.data,
    pvcsQuery.data,
  ]);

  const loadMutation = useMutation({
    mutationFn: (q: K8sYamlQuery) => k8sApi.getResourceYaml(q),
    onSuccess: (res, q) => {
      setYamlText(res.yaml);
      setLastResult(null);
      setLastError(null);
      setSearchParams({ kind: q.kind, namespace: q.namespace, name: q.name }, { replace: true });
      toast.success(`Manifesto ${q.kind}/${q.name} carregado do cluster.`);
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao carregar recurso YAML.';
      setLastError(msg);
      toast.error(msg);
    },
  });

  const diffMutation = useMutation({
    mutationFn: () => k8sApi.diffYaml(yamlText),
    onSuccess: (res) => {
      setDiffResult(res);
      setLastError(null);
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Falha ao gerar diff contra o cluster.';
      setLastError(msg);
      toast.error(msg);
    },
  });

  const applyMutation = useMutation({
    mutationFn: (dryRun: boolean) => k8sApi.applyYaml({ yaml: yamlText, dryRun }),
    onSuccess: (res) => {
      setLastResult(res);
      setLastError(null);
      if (res.dryRun) {
        toast.success(`Dry-Run aprovado: ${res.applied.length} documento(s) válido(s).`);
      } else {
        toast.success(`Apply concluído: ${res.applied.length} recurso(s) aplicado(s) no cluster.`);
        void qc.invalidateQueries({ queryKey: ['k8s'] });
        void qc.invalidateQueries({ queryKey: queryKeys.apps.projects });
        void checkApplied(res.applied);
      }
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Falha ao validar/aplicar YAML.';
      setLastError(msg);
      toast.error(msg);
    },
  });

  // Auto-load when navigating directly via ?kind=&namespace=&name= (deduplicado contra StrictMode)
  const qKindParam = searchParams.get('kind') as K8sYamlQuery['kind'] | null;
  const qNsParam = searchParams.get('namespace');
  const qNameParam = searchParams.get('name');

  useEffect(() => {
    if (qKindParam && RESOURCE_KINDS.includes(qKindParam) && qNsParam && qNameParam) {
      const tupleKey = `${qKindParam}:${qNsParam}:${qNameParam}`;
      if (lastLoadedQueryKeyRef.current === tupleKey) return;
      lastLoadedQueryKeyRef.current = tupleKey;
      setKind(qKindParam);
      setNamespace(qNsParam);
      setResourceName(qNameParam);
      loadMutation.mutate({ kind: qKindParam, namespace: qNsParam, name: qNameParam });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKindParam, qNsParam, qNameParam]);

  const namespaces = overviewQuery.data?.namespaces ?? [];

  const handleDownload = () => {
    const blob = new Blob([yamlText], { type: 'text/yaml;charset=utf-8' });
    triggerBlobDownload(blob, `${resourceName || kind.toLowerCase()}.yaml`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Editor YAML & Apply"
        description="Carregue manifestos vivos do K3s ou crie recursos multi-documento com Dry-Run e validação de segurança."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={diffMutation.isPending || yamlText.trim().length < 10}
              onClick={() => diffMutation.mutate()}
            >
              <GitCompareArrows className="h-3.5 w-3.5" /> Comparar Diff
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={applyMutation.isPending || yamlText.trim().length < 10}
              onClick={() => applyMutation.mutate(true)}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Validar (Dry-Run)
            </Button>
            <Button
              size="sm"
              disabled={applyMutation.isPending || yamlText.trim().length < 10}
              onClick={() => applyMutation.mutate(false)}
            >
              <Play className="h-3.5 w-3.5" /> Aplicar no Cluster (PIN)
            </Button>
          </div>
        }
      />

      {/* Toolbar de carregamento de recurso existente */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FolderOpen className="h-4 w-4 text-primary" /> Carregar Recurso Existente ou Template
          </CardTitle>
          <CardDescription className="text-xs">
            OWASP Policy: parse restrito a JSON_SCHEMA (bloqueia tags YAML arbitrárias) e allowlist de kinds que
            impede escalação RBAC (ClusterRole/RoleBinding/ServiceAccount).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-[170px_180px_1fr_auto]">
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as K8sYamlQuery['kind']);
                setResourceName('');
              }}
              className="h-9 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
            >
              {RESOURCE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <select
              value={namespace}
              onChange={(e) => {
                setNamespace(e.target.value);
                setResourceName('');
              }}
              className="h-9 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
            >
              {namespaces.length === 0 ? (
                <option value={namespace}>{namespace}</option>
              ) : (
                namespaces.map((ns) => (
                  <option key={ns.name} value={ns.name}>
                    {ns.name}
                  </option>
                ))
              )}
            </select>

            <div className="flex gap-2">
              {availableNames.length > 0 ? (
                <select
                  value={resourceName}
                  onChange={(e) => setResourceName(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                >
                  <option value="">Selecione um {kind}...</option>
                  {availableNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  value={resourceName}
                  onChange={(e) => setResourceName(e.target.value)}
                  placeholder={`Nome do ${kind}`}
                  className="font-mono text-xs"
                />
              )}
            </div>

            <Button
              size="sm"
              variant="secondary"
              disabled={!resourceName.trim() || loadMutation.isPending}
              onClick={() => loadMutation.mutate({ kind, namespace, name: resourceName.trim() })}
            >
              <FileCode2 className="h-3.5 w-3.5" /> Carregar
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5" /> Templates:
              </span>
              {Object.entries(STARTER_TEMPLATES).map(([key, tpl]) => (
                <Button
                  key={key}
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 font-mono text-xs"
                  onClick={() => {
                    setYamlText(tpl.yaml);
                    setLastResult(null);
                    setLastError(null);
                  }}
                >
                  {tpl.label}
                </Button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  void navigator.clipboard.writeText(yamlText);
                  toast.success('YAML copiado.');
                }}
              >
                <Copy className="h-3 w-3" /> Copiar
              </Button>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={handleDownload}>
                <Download className="h-3 w-3" /> Baixar .yaml
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* CodeMirror 6 Editor */}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <CodeMirror
            value={yamlText}
            height="480px"
            theme={theme === 'dark' ? oneDark : 'light'}
            extensions={YAML_EDITOR_EXTENSIONS}
            onChange={(value) => setYamlText(value)}
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              highlightActiveLine: true,
              autocompletion: true,
              tabSize: 2,
            }}
            className="text-xs"
          />
        </CardContent>
      </Card>

      {/* Feedback de Validação / Apply */}
      {lastError && (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="p-4 font-mono text-xs text-rose-500">{lastError}</CardContent>
        </Card>
      )}

      {lastResult && (
        <Card className="border-emerald-500/40 bg-emerald-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              {lastResult.dryRun ? 'Validação Dry-Run Aprovada' : 'Recursos Aplicados no Cluster'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 font-mono text-xs">
            {lastResult.applied.map((item, idx) => (
              <div
                key={`${item.kind}-${item.namespace}-${item.name}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-1.5"
              >
                <div>
                  <span className="text-muted-foreground">{item.apiVersion}</span> · <strong>{item.kind}</strong>{' '}
                  {item.namespace ? `${item.namespace}/` : ''}
                  {item.name}
                </div>
                <Badge variant={item.action === 'validated' ? 'secondary' : 'success'}>{item.action}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Modal Diff contra o Cluster */}
      <Dialog open={Boolean(diffResult)} onOpenChange={(o) => !o && setDiffResult(null)}>
        <DialogContent className="flex max-h-[85vh] max-w-4xl flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <GitCompareArrows className="h-4 w-4 text-primary" />
              Diff com Estado Vivo do Cluster ({diffResult?.items.length ?? 0} recurso(s))
            </DialogTitle>
            <DialogDescription className="text-xs">
              Revise exatamente o que será criado ou alterado antes de aplicar no K3s.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-4 overflow-auto pr-1">
            {(diffResult?.items ?? []).map((item, idx) => {
              const lines = computeLcsLineDiff(item.currentYaml, item.proposedYaml);
              const added = lines.filter((l) => l.type === 'added').length;
              const removed = lines.filter((l) => l.type === 'removed').length;
              return (
                <div key={`${item.kind}-${item.name}-${idx}`} className="space-y-1.5 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                    <div>
                      <strong>{item.kind}</strong> {item.namespace ? `${item.namespace}/` : ''}
                      {item.name}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={item.exists ? 'secondary' : 'success'}>
                        {item.exists ? 'Atualização' : 'Novo Recurso'}
                      </Badge>
                      <Badge variant="outline" className="text-emerald-500">
                        +{added}
                      </Badge>
                      <Badge variant="outline" className="text-rose-500">
                        -{removed}
                      </Badge>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-auto rounded-md border bg-[#09090b] p-2 font-mono text-[11px] leading-relaxed">
                    {added === 0 && removed === 0 ? (
                      <p className="p-2 text-zinc-400">Nenhuma diferença detectada em relação ao estado atual.</p>
                    ) : (
                      lines.map((l, li) => (
                        <div
                          key={li}
                          className={
                            l.type === 'added'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : l.type === 'removed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'text-zinc-400'
                          }
                        >
                          <span className="inline-block w-4 select-none opacity-60">
                            {l.type === 'added' ? '+' : l.type === 'removed' ? '-' : ' '}
                          </span>
                          {l.text}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiffResult(null)}>
              Fechar
            </Button>
            <Button
              disabled={applyMutation.isPending}
              onClick={() => {
                setDiffResult(null);
                applyMutation.mutate(false);
              }}
            >
              <Play className="h-3.5 w-3.5" /> Confirmar e Aplicar (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
