import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  KeyRound,
  Loader2,
  PlugZap,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  OciConfigPublic,
  OciGeneratedKeypair,
  OciTestConnectionResult,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { ociApi, parseOciConfigSnippet } from '../api/oci.api';

const COMMON_OCI_REGIONS = [
  'sa-saopaulo-1',
  'sa-vinhedo-1',
  'us-ashburn-1',
  'us-phoenix-1',
  'us-sanjose-1',
  'sa-santiago-1',
  'eu-frankfurt-1',
  'eu-madrid-1',
  'uk-london-1',
];

const RECOMMENDED_IAM_POLICY = `# Se o usuário NÃO estiver no grupo Administrators, crie esta Policy no Root Compartment:
Allow group <SEU_GRUPO> to read usage-report in tenancy
Allow group <SEU_GRUPO> to read usage-budgets in tenancy
Allow group <SEU_GRUPO> to read instance-family in tenancy
Allow group <SEU_GRUPO> to read volume-family in tenancy
Allow group <SEU_GRUPO> to read virtual-network-family in tenancy`;

interface OciSetupCardProps {
  config?: OciConfigPublic;
  isOwner: boolean;
  onConfigured?: () => void;
}

export function OciSetupCard({ config, isOwner, onConfigured }: OciSetupCardProps) {
  const qc = useQueryClient();
  const confirm = useConfirm();

  const [tenancyOcid, setTenancyOcid] = useState('');
  const [userOcid, setUserOcid] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [region, setRegion] = useState('sa-saopaulo-1');
  const [compartmentOcid, setCompartmentOcid] = useState('');
  const [currencyHint, setCurrencyHint] = useState('BRL');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [snippetInput, setSnippetInput] = useState('');
  const [generatedKey, setGeneratedKey] = useState<OciGeneratedKeypair | null>(null);
  const [testResult, setTestResult] = useState<OciTestConnectionResult | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!config || dirty) return;
    setTenancyOcid(config.tenancyOcid || '');
    setUserOcid(config.userOcid || '');
    setFingerprint(config.fingerprint || config.pendingKeyFingerprint || '');
    setRegion(config.region || 'sa-saopaulo-1');
    setCompartmentOcid(config.compartmentOcid || '');
    setCurrencyHint(config.currencyHint || 'BRL');
  }, [config, dirty]);

  const invalidateOci = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.oci.config });
    void qc.invalidateQueries({ queryKey: queryKeys.oci.summary });
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'oci' });
  };

  const generateMutation = useMutation({
    mutationFn: ociApi.generateKeypair,
    onSuccess: (kp) => {
      setGeneratedKey(kp);
      setFingerprint(kp.fingerprint);
      setPrivateKeyPem('');
      setDirty(true);
      toast.success('Par RSA-2048 gerado no cofre! Copie a chave pública abaixo para o Console da Oracle.');
      void qc.invalidateQueries({ queryKey: queryKeys.oci.config });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao gerar chave RSA.'),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const normalizedFp = fingerprint.trim().toLowerCase();
      const pendingFp = (generatedKey?.fingerprint || config?.pendingKeyFingerprint || '').toLowerCase();
      // Só ativa a chave pendente se não há chave PEM colada e (a conta ainda não possui chave ativa OU o usuário escolheu/gerou o fingerprint pendente)
      const shouldUsePending = Boolean(
        !privateKeyPem.trim() &&
          (generatedKey ||
            (config?.hasPendingKeypair &&
              (!config?.hasPrivateKey || (pendingFp && normalizedFp === pendingFp)))),
      );
      return ociApi.saveConfig({
        tenancyOcid: tenancyOcid.trim(),
        userOcid: userOcid.trim(),
        region: region.trim().toLowerCase(),
        fingerprint: normalizedFp || undefined,
        compartmentOcid: compartmentOcid.trim() || undefined,
        privateKeyPem: privateKeyPem.trim() || undefined,
        usePendingKey: shouldUsePending,
        currencyHint: currencyHint.trim().toUpperCase() || 'BRL',
      });
    },
    onSuccess: () => {
      setDirty(false);
      setPrivateKeyPem('');
      setGeneratedKey(null);
      setTestResult(null);
      toast.success('Credenciais Oracle Cloud salvas no cofre AES-256-GCM!');
      invalidateOci();
      onConfigured?.();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar configuração OCI.'),
  });

  const testMutation = useMutation({
    mutationFn: ociApi.testConnection,
    onSuccess: (res) => {
      setTestResult(res);
      if (res.usageApiReachable) {
        toast.success(res.message);
      } else {
        toast.warning(res.message);
      }
      invalidateOci();
    },
    onError: (err) => {
      setTestResult(null);
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao testar conexão OCI.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ociApi.deleteConfig,
    onSuccess: () => {
      setDirty(false);
      setTenancyOcid('');
      setUserOcid('');
      setFingerprint('');
      setCompartmentOcid('');
      setPrivateKeyPem('');
      setGeneratedKey(null);
      setTestResult(null);
      toast.success('Integração Oracle Cloud removida do cofre.');
      invalidateOci();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover configuração OCI.'),
  });

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const applySnippet = () => {
    const parsed = parseOciConfigSnippet(snippetInput);
    let count = 0;
    if (parsed.tenancyOcid) {
      setTenancyOcid(parsed.tenancyOcid);
      count += 1;
    }
    if (parsed.userOcid) {
      setUserOcid(parsed.userOcid);
      count += 1;
    }
    if (parsed.fingerprint) {
      setFingerprint(parsed.fingerprint);
      count += 1;
    }
    if (parsed.region) {
      setRegion(parsed.region);
      count += 1;
    }
    if (count === 0) {
      toast.error('Nenhum campo reconhecido (esperado user=, tenancy=, fingerprint=, region=).');
      return;
    }
    setDirty(true);
    setSnippetInput('');
    toast.success(`${count} campo(s) preenchido(s) automaticamente a partir do snippet da Oracle!`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
  };

  const hasKeyAvailable = Boolean(
    privateKeyPem.trim() || generatedKey || config?.hasPendingKeypair || config?.hasPrivateKey,
  );

  return (
    <div className="space-y-4">
      {!isOwner && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Apenas o <strong>Proprietário (Owner)</strong> pode gerar chaves ou alterar as credenciais da Oracle Cloud.
          </span>
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* Passo a Passo + Gerador RSA + Auto-Parser */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" />
              Setup Assistido (3 passos no Console OCI)
            </CardTitle>
            <CardDescription className="text-xs">
              Sem instalar OCI CLI nem SDK: assinamos as requisições HTTP com RSA-SHA256 nativamente no backend.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {/* Passo 1: Gerar chave RSA */}
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">1. Gerar Chave API (RSA-2048)</span>
                {config?.hasPrivateKey && !generatedKey && (
                  <Badge variant="success" className="text-[10px]">
                    Chave ativa no cofre
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                A chave privada fica salva criptografada (AES-256-GCM) no servidor e nunca sai dele. Você só envia a <strong>chave pública</strong> para a Oracle.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!isOwner || generateMutation.isPending}
                onClick={() => generateMutation.mutate()}
              >
                {generateMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                Gerar Par RSA-2048 no Cofre (PIN)
              </Button>

              {generatedKey && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                      Fingerprint: {generatedKey.fingerprint}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-6 px-2 text-[10px]"
                      onClick={() => void copyText(generatedKey.publicKeyPem, 'Chave Pública PEM')}
                    >
                      <Copy className="h-3 w-3" /> Copiar Pública
                    </Button>
                  </div>
                  <pre className="max-h-32 overflow-auto rounded border bg-zinc-950 p-2 font-mono text-[10px] text-emerald-300">
                    {generatedKey.publicKeyPem}
                  </pre>
                </div>
              )}
            </div>

            {/* Passo 2: Colar no Console da Oracle */}
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <div className="font-semibold">2. Adicionar na Oracle &amp; Colar Preview</div>
              <ol className="list-decimal space-y-1 pl-4 text-[11px] text-muted-foreground">
                <li>
                  No Console OCI, clique no seu <strong>Perfil (canto superior direito) → Meu Perfil → Tokens and Keys → Add API Key</strong>.
                </li>
                <li>
                  Escolha <strong>Paste a public key</strong>, cole a chave gerada acima e clique em <strong>Add</strong>.
                </li>
                <li>
                  Copie o bloco <strong>Configuration File Preview</strong> que a Oracle mostrar e cole aqui:
                </li>
              </ol>
              <textarea
                rows={4}
                value={snippetInput}
                disabled={!isOwner}
                onChange={(e) => setSnippetInput(e.target.value)}
                placeholder={'[DEFAULT]\nuser=ocid1.user.oc1..aaaa...\nfingerprint=aa:bb:cc:...\ntenancy=ocid1.tenancy.oc1..aaaa...\nregion=sa-saopaulo-1'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px]"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!isOwner || !snippetInput.trim()}
                onClick={applySnippet}
              >
                <ClipboardPaste className="h-3.5 w-3.5" /> Preencher Campos Automaticamente
              </Button>
            </div>

            {/* Passo 3: Policy IAM */}
            <details className="rounded-lg border bg-muted/15 p-3">
              <summary className="cursor-pointer font-semibold">
                3. Permissões IAM recomendadas (somente leitura)
              </summary>
              <div className="mt-2 space-y-2">
                <p className="text-[11px] text-muted-foreground">
                  Se sua conta já pertence ao grupo <strong>Administrators</strong>, nenhuma policy extra é necessária. Para um usuário dedicado read-only:
                </p>
                <pre className="overflow-auto rounded border bg-zinc-950 p-2 font-mono text-[10px] text-zinc-200">
                  {RECOMMENDED_IAM_POLICY}
                </pre>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => void copyText(RECOMMENDED_IAM_POLICY, 'Política IAM')}
                >
                  <Copy className="h-3 w-3" /> Copiar Policy IAM
                </Button>
              </div>
            </details>
          </CardContent>
        </Card>

        {/* Formulário de Credenciais & Teste */}
        <Card className="lg:col-span-7">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Credenciais Oracle Cloud (Cofre AES-256-GCM)
                </CardTitle>
                <CardDescription className="text-xs">
                  Todas as chamadas usam exclusivamente endpoints oficiais <code>*.oraclecloud.com</code> sobre HTTPS.
                </CardDescription>
              </div>
              <Badge variant={config?.configured ? 'success' : 'secondary'}>
                {config?.configured ? 'Conectado' : 'Não configurado'}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 text-xs">
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Tenancy OCID</label>
                <Input
                  value={tenancyOcid}
                  disabled={!isOwner}
                  onChange={(e) => {
                    setDirty(true);
                    setTenancyOcid(e.target.value);
                  }}
                  placeholder="ocid1.tenancy.oc1..aaaa..."
                  className="font-mono text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">User OCID</label>
                <Input
                  value={userOcid}
                  disabled={!isOwner}
                  onChange={(e) => {
                    setDirty(true);
                    setUserOcid(e.target.value);
                  }}
                  placeholder="ocid1.user.oc1..aaaa..."
                  className="font-mono text-xs"
                  required
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Região OCI (Home Region)</label>
                  <Input
                    list="oci-regions-list"
                    value={region}
                    disabled={!isOwner}
                    onChange={(e) => {
                      setDirty(true);
                      setRegion(e.target.value);
                    }}
                    placeholder="sa-saopaulo-1"
                    className="font-mono text-xs"
                    required
                  />
                  <datalist id="oci-regions-list">
                    {COMMON_OCI_REGIONS.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Moeda padrão (exibição quando R$ 0,00)
                  </label>
                  <select
                    value={currencyHint}
                    disabled={!isOwner}
                    onChange={(e) => {
                      setDirty(true);
                      setCurrencyHint(e.target.value);
                    }}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  >
                    <option value="BRL">BRL (R$)</option>
                    <option value="USD">USD (US$)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Fingerprint (opcional — derivado da chave)
                  </label>
                  <Input
                    value={fingerprint}
                    disabled={!isOwner}
                    onChange={(e) => {
                      setDirty(true);
                      setFingerprint(e.target.value);
                    }}
                    placeholder="Calculado automaticamente da chave PEM"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Compartment OCID (opcional — padrão: Root)
                  </label>
                  <Input
                    value={compartmentOcid}
                    disabled={!isOwner}
                    onChange={(e) => {
                      setDirty(true);
                      setCompartmentOcid(e.target.value);
                    }}
                    placeholder="Vazio = Tenancy Root"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Chave Privada PEM (opcional se gerada no Passo 1 ou já salva:{' '}
                  <span className="font-mono">{config?.keyPreview || (generatedKey ? 'pendente pronta' : 'nenhuma')}</span>)
                </label>
                <textarea
                  rows={4}
                  value={privateKeyPem}
                  disabled={!isOwner}
                  onChange={(e) => {
                    setDirty(true);
                    setPrivateKeyPem(e.target.value);
                  }}
                  placeholder="-----BEGIN PRIVATE KEY----- (deixe vazio para usar a chave gerada no Passo 1 ou manter a atual)"
                  className="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    !isOwner ||
                    !tenancyOcid.trim() ||
                    !userOcid.trim() ||
                    !region.trim() ||
                    !hasKeyAvailable ||
                    saveMutation.isPending
                  }
                >
                  {saveMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Salvar no Cofre (PIN)
                </Button>

                {config?.configured && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!isOwner || testMutation.isPending}
                      onClick={() => testMutation.mutate()}
                    >
                      {testMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5" />
                      )}
                      Testar Conexão (PIN)
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-rose-500 hover:text-rose-500"
                      disabled={!isOwner || deleteMutation.isPending}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: 'Desconectar Oracle Cloud?',
                            description:
                              'As credenciais e a chave privada RSA serão apagadas permanentemente do cofre criptografado.',
                            confirmLabel: 'Remover Integração',
                          })
                        ) {
                          deleteMutation.mutate();
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Desconectar
                    </Button>
                  </>
                )}
              </div>
            </form>

            {testResult && (
              <div
                className={`space-y-1.5 rounded-lg border p-3 text-xs ${
                  testResult.usageApiReachable
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{testResult.message}</span>
                </div>
                <div className="flex flex-wrap gap-3 font-mono text-[11px] opacity-90">
                  <span>Tenancy: {testResult.tenancyName ?? '—'}</span>
                  {testResult.homeRegionKey && <span>Home Region: {testResult.homeRegionKey}</span>}
                  {testResult.currency && <span>Moeda: {testResult.currency}</span>}
                  <span>Latência: {testResult.latencyMs} ms</span>
                </div>
                {testResult.usageApiError && (
                  <p className="font-mono text-[11px] text-rose-500">{testResult.usageApiError}</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
