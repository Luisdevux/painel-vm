import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Rocket } from 'lucide-react';
import { toast } from 'sonner';
import type { K8sNamespaceSummary } from '@vmcontrol/shared';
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
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { k8sApi } from '../api/k8s.api';

interface DeployWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  namespaces: K8sNamespaceSummary[];
  defaultNamespace?: string;
}

export function DeployWizardDialog({
  open,
  onOpenChange,
  namespaces,
  defaultNamespace,
}: DeployWizardDialogProps) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [namespace, setNamespace] = useState(defaultNamespace || 'default');
  const [image, setImage] = useState('nginx:alpine');
  const [replicas, setReplicas] = useState('1');
  const [port, setPort] = useState('80');
  const [cpuReq, setCpuReq] = useState('50m');
  const [memReq, setMemReq] = useState('64Mi');
  const [cpuLim, setCpuLim] = useState('300m');
  const [memLim, setMemLim] = useState('256Mi');
  const [envText, setEnvText] = useState('');
  const [imagePullSecret, setImagePullSecret] = useState('');
  const [createService, setCreateService] = useState(true);
  const [createIngress, setCreateIngress] = useState(false);
  const [ingressHost, setIngressHost] = useState('');
  const [createPvc, setCreatePvc] = useState(false);
  const [pvcSize, setPvcSize] = useState('1Gi');
  const [pvcMountPath, setPvcMountPath] = useState('/data');
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    if (open) {
      if (defaultNamespace) setNamespace(defaultNamespace);
    } else {
      setName('');
      setImage('nginx:alpine');
      setReplicas('1');
      setPort('80');
      setCpuReq('50m');
      setMemReq('64Mi');
      setCpuLim('300m');
      setMemLim('256Mi');
      setEnvText('');
      setImagePullSecret('');
      setCreateService(true);
      setCreateIngress(false);
      setIngressHost('');
      setCreatePvc(false);
      setPvcSize('1Gi');
      setPvcMountPath('/data');
      setShowPreview(false);
    }
  }, [open, defaultNamespace]);

  const generatedYaml = useMemo(() => {
    const safeName = (name.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-') || 'meu-app').replace(/^-+|-+$/g, '') || 'meu-app';
    const ns = namespace.trim() || 'default';
    const parsedRep = Number(replicas);
    const rep = Math.max(0, Math.min(20, replicas.trim() !== '' && Number.isFinite(parsedRep) ? parsedRep : 1));
    const parsedPort = Number(port);
    const portNum = Math.max(1, Math.min(65535, port.trim() !== '' && Number.isFinite(parsedPort) ? parsedPort : 80));

    const envPairs = envText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const idx = l.indexOf('=');
        return { key: l.slice(0, idx).trim(), value: l.slice(idx + 1).trim() };
      })
      .filter((e) => e.key.length > 0);

    const docs: string[] = [];

    if (createPvc) {
      docs.push(`apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: ${safeName}-data
  namespace: ${ns}
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: ${pvcSize.trim() || '1Gi'}`);
    }

    const envYaml =
      envPairs.length > 0
        ? `\n          env:\n${envPairs
            .map((e) => `            - name: ${JSON.stringify(e.key)}\n              value: ${JSON.stringify(e.value)}`)
            .join('\n')}`
        : '';

    const volMountYaml = createPvc
      ? `\n          volumeMounts:\n            - name: data\n              mountPath: ${JSON.stringify(pvcMountPath.trim() || '/data')}`
      : '';

    const volYaml = createPvc
      ? `\n      volumes:\n        - name: data\n          persistentVolumeClaim:\n            claimName: ${safeName}-data`
      : '';

    const pullSecYaml = imagePullSecret.trim()
      ? `\n      imagePullSecrets:\n        - name: ${imagePullSecret.trim()}`
      : '';

    docs.push(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${safeName}
  namespace: ${ns}
  labels:
    app: ${safeName}
spec:
  replicas: ${rep}
  selector:
    matchLabels:
      app: ${safeName}
  template:
    metadata:
      labels:
        app: ${safeName}
    spec:${pullSecYaml}
      containers:
        - name: ${safeName}
          image: ${JSON.stringify(image.trim() || 'nginx:alpine')}
          ports:
            - containerPort: ${portNum}${envYaml}${volMountYaml}
          resources:
            requests:
              cpu: ${cpuReq.trim() || '50m'}
              memory: ${memReq.trim() || '64Mi'}
            limits:
              cpu: ${cpuLim.trim() || '300m'}
              memory: ${memLim.trim() || '256Mi'}${volYaml}`);

    if (createService || createIngress) {
      docs.push(`apiVersion: v1
kind: Service
metadata:
  name: ${safeName}-svc
  namespace: ${ns}
spec:
  type: ClusterIP
  selector:
    app: ${safeName}
  ports:
    - name: http
      port: ${portNum}
      targetPort: ${portNum}`);
    }

    if (createIngress && ingressHost.trim()) {
      docs.push(`apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ${safeName}-ingress
  namespace: ${ns}
spec:
  ingressClassName: traefik
  rules:
    - host: ${JSON.stringify(ingressHost.trim())}
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: ${safeName}-svc
                port:
                  number: ${portNum}`);
    }

    return docs.join('\n---\n') + '\n';
  }, [
    name,
    namespace,
    image,
    replicas,
    port,
    cpuReq,
    memReq,
    cpuLim,
    memLim,
    envText,
    imagePullSecret,
    createService,
    createIngress,
    ingressHost,
    createPvc,
    pvcSize,
    pvcMountPath,
  ]);

  const ingressHostMissing = createIngress && !ingressHost.trim();

  const deployMutation = useMutation({
    mutationFn: (dryRun: boolean) => k8sApi.applyYaml({ yaml: generatedYaml, dryRun }),
    onSuccess: (res) => {
      if (res.dryRun) {
        toast.success(`Dry-Run aprovado para ${res.applied.length} recurso(s)!`);
      } else {
        toast.success(`Deploy aplicado: ${res.applied.map((a) => `${a.kind}/${a.name}`).join(', ')}`);
        void qc.invalidateQueries({ queryKey: ['k8s'] });
        onOpenChange(false);
      }
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha ao aplicar deploy.'),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Rocket className="h-4 w-4 text-primary" /> Novo Deploy Kubernetes (Wizard)
          </DialogTitle>
          <DialogDescription className="text-xs">
            Gera automaticamente Deployment + Service + Ingress/PVC e aplica via Server-Side Apply (PIN).
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Nome da Aplicação</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ex: minha-api"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Namespace</label>
              <select
                value={namespace}
                onChange={(e) => setNamespace(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
              >
                {namespaces.length === 0 ? (
                  <option value="default">default</option>
                ) : (
                  namespaces.map((ns) => (
                    <option key={ns.name} value={ns.name}>
                      {ns.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_90px_90px]">
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Imagem Docker</label>
              <Input
                value={image}
                onChange={(e) => setImage(e.target.value)}
                placeholder="ghcr.io/usuario/app:latest"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Réplicas</label>
              <Input
                type="number"
                min={0}
                max={20}
                value={replicas}
                onChange={(e) => setReplicas(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Porta</label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">CPU Request</label>
              <Input value={cpuReq} onChange={(e) => setCpuReq(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">RAM Request</label>
              <Input value={memReq} onChange={(e) => setMemReq(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">CPU Limit</label>
              <Input value={cpuLim} onChange={(e) => setCpuLim(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">RAM Limit</label>
              <Input value={memLim} onChange={(e) => setMemLim(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">
              ImagePullSecret (opcional, para registries privados)
            </label>
            <Input
              value={imagePullSecret}
              onChange={(e) => setImagePullSecret(e.target.value)}
              placeholder="ex: ghcr-secret"
              className="h-8 font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">Variáveis de Ambiente (CHAVE=VALOR por linha)</label>
            <textarea
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              rows={3}
              placeholder={'NODE_ENV=production\nPORT=3000'}
              className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
            />
          </div>

          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between">
              <span className={createIngress ? 'text-muted-foreground' : ''}>
                Criar Service ClusterIP {createIngress ? '(obrigatório com Ingress)' : ''}
              </span>
              <Switch
                checked={createService || createIngress}
                disabled={createIngress}
                onCheckedChange={setCreateService}
              />
            </div>
            <div className="flex items-center justify-between">
              <span>Criar Ingress Traefik (HTTP/HTTPS)</span>
              <Switch checked={createIngress} onCheckedChange={setCreateIngress} />
            </div>
            {createIngress && (
              <Input
                value={ingressHost}
                onChange={(e) => setIngressHost(e.target.value)}
                placeholder="app.seudominio.com"
                className="h-8 font-mono text-xs"
              />
            )}
            <div className="flex items-center justify-between">
              <span>Anexar Volume Persistente (PVC)</span>
              <Switch checked={createPvc} onCheckedChange={setCreatePvc} />
            </div>
            {createPvc && (
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={pvcSize}
                  onChange={(e) => setPvcSize(e.target.value)}
                  placeholder="1Gi"
                  className="h-8 font-mono text-xs"
                />
                <Input
                  value={pvcMountPath}
                  onChange={(e) => setPvcMountPath(e.target.value)}
                  placeholder="/data"
                  className="h-8 font-mono text-xs"
                />
              </div>
            )}
          </div>

          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setShowPreview((s) => !s)}
            >
              {showPreview ? 'Ocultar' : 'Pré-visualizar'} YAML gerado
            </Button>
            {showPreview && (
              <pre className="mt-2 max-h-48 overflow-auto rounded-md border bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-200">
                {generatedYaml}
              </pre>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            variant="outline"
            disabled={!name.trim() || !image.trim() || ingressHostMissing || deployMutation.isPending}
            onClick={() => deployMutation.mutate(true)}
          >
            Validar (Dry-Run)
          </Button>
          <Button
            disabled={!name.trim() || !image.trim() || ingressHostMissing || deployMutation.isPending}
            onClick={() => deployMutation.mutate(false)}
          >
            <Rocket className="h-3.5 w-3.5" /> Implantar (PIN)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
