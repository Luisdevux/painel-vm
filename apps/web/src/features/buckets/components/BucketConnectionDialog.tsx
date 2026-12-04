import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BucketConnectionInput,
  BucketConnectionPublic,
  BucketProvider,
  BucketTestConnectionResult,
} from '@vmcontrol/shared';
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
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { bucketsApi } from '../api/buckets.api';

interface Props {
  open: boolean;
  editing: BucketConnectionPublic | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (saved: BucketConnectionPublic) => void;
}

const PROVIDER_DEFAULTS: Record<
  BucketProvider,
  { label: string; region: string; port: string; forcePathStyle: boolean; hint: string }
> = {
  garage: {
    label: 'Garage S3',
    region: 'garage',
    port: '3900',
    forcePathStyle: true,
    hint: 'Compatível com Deuxfleurs Garage (porta típica 3900, região "garage", path-style).',
  },
  minio: {
    label: 'MinIO',
    region: 'us-east-1',
    port: '9000',
    forcePathStyle: true,
    hint: 'Compatível com MinIO self-hosted (porta típica 9000, path-style).',
  },
  r2: {
    label: 'Cloudflare R2',
    region: 'auto',
    port: '',
    forcePathStyle: true,
    hint: 'Endpoint <accountid>.r2.cloudflarestorage.com, região "auto".',
  },
  s3: {
    label: 'AWS S3',
    region: 'us-east-1',
    port: '',
    forcePathStyle: false,
    hint: 'Endpoint s3.<region>.amazonaws.com com virtual-host style.',
  },
  b2: {
    label: 'Backblaze B2',
    region: 'us-west-004',
    port: '',
    forcePathStyle: true,
    hint: 'Endpoint s3.<region>.backblazeb2.com.',
  },
  custom: {
    label: 'Outro S3',
    region: 'us-east-1',
    port: '',
    forcePathStyle: true,
    hint: 'Qualquer servidor compatível com AWS Signature v4.',
  },
};

export function BucketConnectionDialog({ open, editing, onOpenChange, onSaved }: Props) {
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<BucketProvider>('garage');
  const [endpoint, setEndpoint] = useState('');
  const [portText, setPortText] = useState('');
  const [useSsl, setUseSsl] = useState(true);
  const [publicUrl, setPublicUrl] = useState('');
  const [region, setRegion] = useState('garage');
  const [bucket, setBucket] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [forcePathStyle, setForcePathStyle] = useState(true);
  const [allowInsecureTls, setAllowInsecureTls] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [testResult, setTestResult] = useState<BucketTestConnectionResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setTestError(null);
    setShowSecret(false);

    if (editing) {
      setName(editing.name);
      setProvider(editing.provider);
      setEndpoint(editing.endpoint);
      setPortText(editing.port ? String(editing.port) : '');
      setUseSsl(editing.useSsl);
      setPublicUrl(editing.publicUrl);
      setRegion(editing.region);
      setBucket(editing.bucket);
      setAccessKeyId('');
      setSecretAccessKey('');
      setForcePathStyle(editing.forcePathStyle);
      setAllowInsecureTls(editing.allowInsecureTls);
      setReadOnly(editing.readOnly);
    } else {
      setName('');
      setProvider('garage');
      setEndpoint('');
      setPortText('3900');
      setUseSsl(true);
      setPublicUrl('');
      setRegion('garage');
      setBucket('');
      setAccessKeyId('');
      setSecretAccessKey('');
      setForcePathStyle(true);
      setAllowInsecureTls(false);
      setReadOnly(false);
    }
  }, [open, editing]);

  const handleProviderChange = (next: BucketProvider) => {
    setProvider(next);
    if (!editing) {
      const def = PROVIDER_DEFAULTS[next];
      setRegion(def.region);
      setPortText(def.port);
      setForcePathStyle(def.forcePathStyle);
    }
  };

  // Se o usuário colar uma URL completa no campo Endpoint (ex.: http://s3.faculdade.br:3900),
  // extrai protocolo (useSsl) e porta automaticamente para evitar confusão.
  const handleEndpointBlur = () => {
    const raw = endpoint.trim();
    if (!raw) return;
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw);
        setUseSsl(u.protocol === 'https:');
        if (u.port) {
          setPortText(u.port);
        } else {
          setPortText(u.protocol === 'https:' ? '' : '80');
        }
        const hostWithPath = `${u.hostname}${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}`;
        setEndpoint(hostWithPath);
      } catch {
        // mantém valor bruto
      }
    } else if (/^[^/:]+:\d+$/.test(raw)) {
      const [h, p] = raw.split(':');
      if (h && p) {
        setEndpoint(h);
        setPortText(p);
      }
    }
  };

  const parsedPort = useMemo(() => {
    const clean = portText.trim();
    if (!clean) return null;
    const n = Number.parseInt(clean, 10);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
  }, [portText]);

  const previewEndpoint = useMemo(() => {
    const raw = endpoint.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!raw) return '';
    const scheme = useSsl ? 'https' : 'http';
    const isDefault = (useSsl && parsedPort === 443) || (!useSsl && parsedPort === 80);
    const hasPortInRaw = /:\d+(\/|$)/.test(raw);
    if (parsedPort && !isDefault && !hasPortInRaw) {
      const slashIdx = raw.indexOf('/');
      if (slashIdx > 0) {
        return `${scheme}://${raw.slice(0, slashIdx)}:${parsedPort}${raw.slice(slashIdx)}`;
      }
      return `${scheme}://${raw}:${parsedPort}`;
    }
    return `${scheme}://${raw}`;
  }, [endpoint, useSsl, parsedPort]);

  const testMutation = useMutation({
    mutationFn: () =>
      bucketsApi.testConnection({
        connectionId: editing?.id,
        provider,
        endpoint: endpoint.trim(),
        port: parsedPort,
        useSsl,
        region: region.trim() || 'garage',
        bucket: bucket.trim(),
        accessKeyId: accessKeyId.trim() || undefined,
        secretAccessKey: secretAccessKey.trim() || undefined,
        forcePathStyle,
        allowInsecureTls,
      }),
    onSuccess: (res) => {
      setTestResult(res);
      setTestError(null);
      toast.success(res.message);
    },
    onError: (err) => {
      setTestResult(null);
      const msg = err instanceof ApiClientError ? err.message : 'Falha ao testar conexão S3.';
      setTestError(msg);
      toast.error(msg);
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: BucketConnectionInput = {
        id: editing?.id,
        name: name.trim(),
        provider,
        endpoint: endpoint.trim(),
        port: parsedPort,
        useSsl,
        publicUrl: publicUrl.trim(),
        region: region.trim() || 'garage',
        bucket: bucket.trim(),
        accessKeyId: accessKeyId.trim() || undefined,
        secretAccessKey: secretAccessKey.trim() || undefined,
        forcePathStyle,
        allowInsecureTls,
        readOnly,
      };
      return bucketsApi.saveConnection(payload);
    },
    onSuccess: (saved) => {
      toast.success(editing ? `Conexão "${saved.name}" atualizada.` : `Conexão "${saved.name}" salva no cofre.`);
      onSaved(saved);
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar conexão.');
    },
  });

  const canSubmit =
    Boolean(name.trim()) &&
    Boolean(endpoint.trim()) &&
    Boolean(bucket.trim()) &&
    (Boolean(editing) || (Boolean(accessKeyId.trim()) && Boolean(secretAccessKey.trim())));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar Conexão — ${editing.name}` : 'Conectar Bucket S3 / Garage'}</DialogTitle>
          <DialogDescription>
            Credenciais ficam criptografadas com AES-256-GCM no cofre do painel e nunca são enviadas de volta ao navegador.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Provedor */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Provedor S3-compatível</label>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(PROVIDER_DEFAULTS) as BucketProvider[]).map((key) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={provider === key ? 'default' : 'outline'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => handleProviderChange(key)}
                >
                  {PROVIDER_DEFAULTS[key].label}
                </Button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">{PROVIDER_DEFAULTS[provider].hint}</p>
          </div>

          {/* Nome + Bucket */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Nome da Conexão *</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Garage Faculdade — RotaRDV"
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Nome do Bucket *</label>
              <Input
                value={bucket}
                onChange={(e) => setBucket(e.target.value)}
                placeholder="Ex: rotardv"
                className="font-mono text-xs"
              />
            </div>
          </div>

          {/* Endpoint + Porta + SSL */}
          <div className="grid gap-3 sm:grid-cols-12">
            <div className="space-y-1 sm:col-span-6">
              <label className="flex items-center gap-1 text-xs font-medium">
                Endpoint / Host *
                <InfoTip text="Informe o host (ex.: s3.faculdade.edu.br) ou cole a URL completa — protocolo e porta serão preenchidos automaticamente." />
              </label>
              <Input
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                onBlur={handleEndpointBlur}
                placeholder="s3.faculdade.edu.br"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-3">
              <label className="text-xs font-medium">Porta (opcional)</label>
              <Input
                value={portText}
                onChange={(e) => setPortText(e.target.value.replace(/[^\d]/g, ''))}
                placeholder={useSsl ? '443 / 3900' : '80 / 3900'}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-3">
              <label className="text-xs font-medium">Região</label>
              <Input
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="garage"
                className="font-mono text-xs"
              />
            </div>
          </div>

          {previewEndpoint && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-1.5 text-[11px]">
              <span className="text-muted-foreground">Endpoint resolvido:</span>
              <code className="break-all font-mono font-medium text-foreground">{previewEndpoint}</code>
            </div>
          )}

          {/* Access Key & Secret Key */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">
                Access Key ID {editing ? '(opcional para manter)' : '*'}
              </label>
              <Input
                value={accessKeyId}
                onChange={(e) => setAccessKeyId(e.target.value)}
                placeholder={editing ? `Atual: ${editing.accessKeyIdPreview}` : 'GK... / AKIA...'}
                autoComplete="off"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">
                Secret Access Key {editing ? '(opcional para manter)' : '*'}
              </label>
              <div className="relative">
                <Input
                  type={showSecret ? 'text' : 'password'}
                  value={secretAccessKey}
                  onChange={(e) => setSecretAccessKey(e.target.value)}
                  placeholder={editing ? '•••••••• (deixe vazio para manter)' : 'Secret do bucket'}
                  autoComplete="new-password"
                  className="pr-9 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground"
                  aria-label={showSecret ? 'Ocultar secret' : 'Mostrar secret'}
                >
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* URL Pública Opcional */}
          <div className="space-y-1">
            <label className="flex items-center gap-1 text-xs font-medium">
              URL Pública do Bucket (opcional)
              <InfoTip text="Se o Garage/CDN expõe os arquivos via uma URL pública (ex.: https://cdn.faculdade.edu.br/rotardv), informe aqui para habilitar o botão Copiar/Abrir URL pública nos objetos." />
            </label>
            <Input
              value={publicUrl}
              onChange={(e) => setPublicUrl(e.target.value)}
              placeholder="https://arquivos.seudominio.com/rotardv (opcional)"
              className="font-mono text-xs"
            />
          </div>

          {/* Switches de Protocolo / Segurança */}
          <div className="grid gap-2.5 rounded-lg border bg-card/50 p-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-medium">Usar SSL (HTTPS)</div>
                <div className="text-[11px] text-muted-foreground">Equivalente a USE_SSL=true</div>
              </div>
              <Switch checked={useSsl} onCheckedChange={setUseSsl} />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-medium">Force Path-Style</div>
                <div className="text-[11px] text-muted-foreground">Recomendado p/ Garage e MinIO</div>
              </div>
              <Switch checked={forcePathStyle} onCheckedChange={setForcePathStyle} />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-medium">Modo Somente Leitura</div>
                <div className="text-[11px] text-muted-foreground">Bloqueia upload, renomear e excluir</div>
              </div>
              <Switch checked={readOnly} onCheckedChange={setReadOnly} />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-medium">Aceitar TLS Autoassinado</div>
                <div className="text-[11px] text-muted-foreground">Para HTTPS interno da faculdade</div>
              </div>
              <Switch checked={allowInsecureTls} onCheckedChange={setAllowInsecureTls} disabled={!useSsl} />
            </label>
          </div>

          {/* Resultado do Teste */}
          {testResult && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{testResult.message}</span>
              </div>
              {testResult.discoveredBuckets.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] opacity-80">Buckets encontrados (clique para usar):</span>
                  {testResult.discoveredBuckets.map((b) => (
                    <Badge
                      key={b}
                      variant={bucket === b ? 'default' : 'secondary'}
                      className="cursor-pointer font-mono text-[11px]"
                      onClick={() => setBucket(b)}
                    >
                      {b}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}

          {testError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-words">{testError}</span>
            </div>
          )}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={testMutation.isPending || !endpoint.trim()}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlugZap className="h-3.5 w-3.5" />
            )}
            Testar Conexão (PIN)
          </Button>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canSubmit || saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              {editing ? 'Salvar Alterações (PIN)' : 'Salvar Conexão (PIN)'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
