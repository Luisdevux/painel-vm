import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ConfigBundleSection,
  ConfigBundleSummary,
  EncryptedConfigBundle,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { triggerBlobDownload } from '@/core/utils/download';
import { formatDateTime } from '@/core/utils/format';
import { overviewApi } from '@/features/overview/api/overview.api';

const SECTION_LABELS: Record<ConfigBundleSection, string> = {
  preferences: 'Preferências globais do painel',
  statusPage: 'Configuração da Status Page (/status)',
  healthChecks: 'Endpoints de Health-Check',
  alerts: 'Regras e canais de alerta',
  webhooks: 'Webhooks de Auto-Deploy Git',
  snippets: 'Snippets de terminal',
  buckets: 'Conexões de Buckets S3',
  backups: 'Configurações & políticas de Backup S3/R2',
  cloudflare: 'Credenciais da API Cloudflare',
  oci: 'Credenciais Oracle Cloud (OCI)',
};

function generatePassphrase(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function PanelConfigTransferTab({ isOwner }: { isOwner: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();

  // Export
  const [exportPass, setExportPass] = useState('');
  const [showExportPass, setShowExportPass] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);

  // Import
  const [bundleFileName, setBundleFileName] = useState<string | null>(null);
  const [parsedBundle, setParsedBundle] = useState<EncryptedConfigBundle | null>(null);
  const [importPass, setImportPass] = useState('');
  const [preview, setPreview] = useState<ConfigBundleSummary | null>(null);
  const [selectedSections, setSelectedSections] = useState<ConfigBundleSection[]>([]);
  const [lastRestored, setLastRestored] = useState<Record<string, string> | null>(null);

  const exportMutation = useMutation({
    mutationFn: () =>
      overviewApi.exportConfigBundle({
        passphrase: exportPass,
        includeSecrets,
      }),
    onSuccess: (res) => {
      const blob = new Blob([JSON.stringify(res.bundle, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      triggerBlobDownload(blob, res.fileName);
      toast.success(`Backup criptografado gerado: ${res.fileName}`);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao exportar configuração.'),
  });

  const previewMutation = useMutation({
    mutationFn: () =>
      overviewApi.previewConfigImport({
        passphrase: importPass,
        bundle: parsedBundle!,
      }),
    onSuccess: (summary) => {
      setPreview(summary);
      setLastRestored(null);
      const available: ConfigBundleSection[] = [];
      if (summary.counts.preferences) available.push('preferences');
      if (summary.counts.statusPage) available.push('statusPage');
      if (summary.counts.healthChecks > 0) available.push('healthChecks');
      if (summary.counts.alertRules > 0 || summary.counts.alertChannels > 0) available.push('alerts');
      if (summary.counts.webhooks > 0) available.push('webhooks');
      if (summary.counts.snippets > 0) available.push('snippets');
      if (summary.counts.buckets > 0) available.push('buckets');
      if (summary.counts.backupPolicies > 0 || summary.counts.hasBackupS3) available.push('backups');
      if (summary.counts.hasCloudflareApi) available.push('cloudflare');
      if (summary.counts.hasOciConfig) available.push('oci');
      setSelectedSections(available);
      toast.success('Bundle descriptografado e validado! Selecione as seções abaixo para aplicar.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao descriptografar arquivo.'),
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      overviewApi.applyConfigImport({
        passphrase: importPass,
        bundle: parsedBundle!,
        sections: selectedSections,
      }),
    onSuccess: (res) => {
      setLastRestored(res.restored);
      toast.success('Configurações selecionadas restauradas com sucesso!');
      void qc.invalidateQueries();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao restaurar configurações.'),
  });

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text) as EncryptedConfigBundle;
      if (json.format !== 'vmcontrol-config-bundle-v1') {
        toast.error('Arquivo inválido: esperado formato vmcontrol-config-bundle-v1 (.vmc.json).');
        return;
      }
      setBundleFileName(file.name);
      setParsedBundle(json);
      setPreview(null);
      setLastRestored(null);
    } catch {
      toast.error('Não foi possível ler o arquivo JSON.');
    }
  };

  const toggleSection = (sec: ConfigBundleSection) => {
    setSelectedSections((prev) =>
      prev.includes(sec) ? prev.filter((s) => s !== sec) : [...prev, sec],
    );
  };

  const handleExportSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (exportPass.length < 12) {
      toast.error('Use uma frase-senha com pelo menos 12 caracteres.');
      return;
    }
    exportMutation.mutate();
  };

  if (!isOwner) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="h-4 w-4 text-amber-500" />
            Restrito ao Administrador Principal (Owner)
          </CardTitle>
          <CardDescription>
            Apenas o Owner pode exportar ou restaurar o backup criptografado de configurações do painel.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      {/* Exportar */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileKey2 className="h-4 w-4 text-emerald-500" />
            Exportar Backup Criptografado (.vmc.json)
          </CardTitle>
          <CardDescription>
            Gera um arquivo portátil criptografado com <strong>AES-256-GCM + scrypt</strong> contendo preferências, health-checks, Status Page, alertas, webhooks e snippets para restaurar em outra VM em segundos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleExportSubmit} className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="cfg-exp-pass" className="font-medium">
                  Frase-senha de criptografia (mín. 12 caracteres)
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => {
                    setExportPass(generatePassphrase());
                    setShowExportPass(true);
                  }}
                >
                  <RefreshCw className="h-3 w-3" /> Gerar forte
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  id="cfg-exp-pass"
                  type={showExportPass ? 'text' : 'password'}
                  value={exportPass}
                  onChange={(e) => setExportPass(e.target.value)}
                  placeholder="Digite ou gere uma frase-senha forte..."
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-9 w-9 shrink-0"
                  onClick={() => setShowExportPass((v) => !v)}
                  aria-label="Alternar visibilidade da frase-senha"
                >
                  {showExportPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Guarde esta frase-senha no seu cofre (Bitwarden/1Password) — ela não fica salva no servidor.
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2.5">
              <div>
                <p className="font-medium">Incluir segredos e credenciais de integrações</p>
                <p className="text-[11px] text-muted-foreground">
                  Inclui URLs de canais Discord/Telegram, segredos de webhooks Git, chaves S3/Buckets e token Cloudflare API.
                </p>
              </div>
              <Switch
                checked={includeSecrets}
                onCheckedChange={setIncludeSecrets}
                aria-label="Incluir segredos no backup"
              />
            </div>

            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={exportMutation.isPending || exportPass.length < 12}
            >
              <Download className="h-4 w-4" />
              {exportMutation.isPending
                ? 'Criptografando e gerando arquivo...'
                : 'Baixar Backup Criptografado (PIN)'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Importar */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Upload className="h-4 w-4 text-sky-500" />
            Restaurar / Importar Bundle (.vmc.json)
          </CardTitle>
          <CardDescription>
            Descriptografe primeiro em modo <strong>Prévia (Dry-Run)</strong> para inspecionar o conteúdo antes de aplicar qualquer alteração.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="cfg-imp-file" className="font-medium">
              Arquivo .vmc.json
            </label>
            <input
              id="cfg-imp-file"
              type="file"
              accept=".json,.vmc.json,application/json"
              onChange={(e) => void handleFileChange(e)}
              className="block w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
            />
            {bundleFileName && parsedBundle && (
              <p className="font-mono text-[11px] text-muted-foreground">
                Carregado: {bundleFileName} · origem: {parsedBundle.sourceHost} ·{' '}
                {formatDateTime(parsedBundle.createdAt)}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cfg-imp-pass" className="font-medium">
              Frase-senha usada na exportação
            </label>
            <Input
              id="cfg-imp-pass"
              type="password"
              value={importPass}
              onChange={(e) => setImportPass(e.target.value)}
              placeholder="Informe a frase-senha do backup"
              className="font-mono text-xs"
            />
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={!parsedBundle || !importPass || previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
          >
            <Lock className="h-3.5 w-3.5" />
            {previewMutation.isPending
              ? 'Descriptografando...'
              : 'Descriptografar & Ver Prévia (PIN)'}
          </Button>

          {preview && (
            <div className="space-y-3 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-sky-600 dark:text-sky-300">
                  Conteúdo encontrado ({preview.sourceHost})
                </span>
                <Badge variant={preview.includeSecrets ? 'warning' : 'secondary'}>
                  {preview.includeSecrets ? 'Com segredos' : 'Sem segredos'}
                </Badge>
              </div>

              <div className="space-y-1.5">
                {(Object.keys(SECTION_LABELS) as ConfigBundleSection[]).map((sec) => {
                  const detail =
                    sec === 'preferences'
                      ? preview.counts.preferences
                        ? 'disponível'
                        : 'vazio'
                      : sec === 'statusPage'
                        ? preview.counts.statusPage
                          ? 'disponível'
                          : 'vazio'
                        : sec === 'healthChecks'
                          ? `${preview.counts.healthChecks} endpoint(s)`
                          : sec === 'alerts'
                            ? `${preview.counts.alertRules} regra(s) · ${preview.counts.alertChannels} canal(is)`
                            : sec === 'webhooks'
                              ? `${preview.counts.webhooks} webhook(s)`
                              : sec === 'snippets'
                                ? `${preview.counts.snippets} snippet(s)`
                                : sec === 'buckets'
                                  ? `${preview.counts.buckets} conexão(ões)`
                                  : sec === 'backups'
                                    ? `${preview.counts.backupPolicies} política(s)${preview.counts.hasBackupS3 ? ' + S3' : ''}`
                                    : preview.counts.hasCloudflareApi
                                      ? 'configurado'
                                      : 'vazio';
                  const checked = selectedSections.includes(sec);
                  return (
                    <label
                      key={sec}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded border bg-card/80 px-2.5 py-1.5"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSection(sec)}
                          className="h-3.5 w-3.5 accent-primary"
                        />
                        <span>{SECTION_LABELS[sec]}</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">{detail}</span>
                    </label>
                  );
                })}
              </div>

              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={selectedSections.length === 0 || applyMutation.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Aplicar configurações importadas?',
                      description: `As ${selectedSections.length} seção(ões) selecionada(s) serão aplicadas neste painel.`,
                      confirmLabel: 'Restaurar Agora',
                    })
                  ) {
                    applyMutation.mutate();
                  }
                }}
              >
                <CheckCircle2 className="h-4 w-4" />
                {applyMutation.isPending
                  ? 'Aplicando...'
                  : `Aplicar ${selectedSections.length} Seção(ões) Selecionada(s) (PIN)`}
              </Button>
            </div>
          )}

          {lastRestored && (
            <div className="space-y-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 font-mono text-[11px]">
              <div className="font-semibold text-emerald-500">Restauração concluída:</div>
              {Object.entries(lastRestored).map(([k, msg]) => (
                <div key={k}>
                  • <strong>{k}</strong>: {msg}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
