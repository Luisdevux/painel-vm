import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileJson,
  Loader2,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CloudflareBlueprintSchema,
  type CloudflareBlueprint,
  type CloudflareBlueprintSection,
  type ExportCloudflareBlueprintResponse,
  type ImportCloudflareBlueprintResult,
  type PreviewCloudflareBlueprintResponse,
} from '@vmcontrol/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { monitoringApi } from '../api/monitoring.api';

interface CloudflareBlueprintPanelProps {
  apiConfigured: boolean;
  zoneName: string;
}

const SECTION_LABELS: ReadonlyArray<{ id: CloudflareBlueprintSection; label: string; hint: string }> = [
  { id: 'tunnelRoutes', label: 'Rotas do Tunnel', hint: 'Hostnames, services, paths, originRequest e catch-all' },
  { id: 'dnsRecords', label: 'Registros DNS', hint: 'CNAMEs (trocados para o novo túnel), A, TXT e MX' },
  { id: 'zoneSettings', label: 'Zone Settings (SSL/TLS)', hint: 'SSL, HTTPS, Security Level, HTTP/3, Brotli e TLS' },
  { id: 'accessApps', label: 'Access (Zero Trust)', hint: 'Aplicações SSO protegidas por e-mail' },
  { id: 'firewallRules', label: 'Firewall (IP Access Rules)', hint: 'Regras de bloqueio/challenge/whitelist por IP ou país' },
  { id: 'wafRules', label: 'WAF Custom Rules', hint: 'Regras customizadas da fase http_request_firewall_custom' },
];

export function CloudflareBlueprintPanel({ apiConfigured, zoneName }: CloudflareBlueprintPanelProps) {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Export state
  const [templatizeDomain, setTemplatizeDomain] = useState(true);
  const [anonymizeEmails, setAnonymizeEmails] = useState(true);
  const [exported, setExported] = useState<ExportCloudflareBlueprintResponse | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);

  // Import state
  const [rawInput, setRawInput] = useState('');
  const [parsedBlueprint, setParsedBlueprint] = useState<CloudflareBlueprint | null>(null);
  const [targetDomain, setTargetDomain] = useState(zoneName);
  const [ownerEmail, setOwnerEmail] = useState(session?.email ?? '');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [selectedSections, setSelectedSections] = useState<CloudflareBlueprintSection[]>([
    'tunnelRoutes',
    'dnsRecords',
    'zoneSettings',
    'accessApps',
    'firewallRules',
    'wafRules',
  ]);
  const [preview, setPreview] = useState<PreviewCloudflareBlueprintResponse | null>(null);
  const [importResult, setImportResult] = useState<ImportCloudflareBlueprintResult | null>(null);

  const exportMutation = useMutation({
    mutationFn: () =>
      monitoringApi.exportCloudflareBlueprint({ templatizeDomain, anonymizeEmails }),
    onSuccess: (res) => {
      setExported(res);
      toast.success('Configurações da Cloudflare extraídas em JSON!');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao exportar blueprint Cloudflare.');
    },
  });

  const previewMutation = useMutation({
    mutationFn: (bp: CloudflareBlueprint) =>
      monitoringApi.previewCloudflareBlueprint({
        blueprint: bp,
        targetDomain: targetDomain.trim() || undefined,
        ownerEmail: ownerEmail.trim() || undefined,
      }),
    onSuccess: (res) => {
      setPreview(res);
      setImportResult(null);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao gerar prévia.');
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      if (!parsedBlueprint) throw new Error('Carregue um Blueprint JSON válido.');
      return monitoringApi.importCloudflareBlueprint({
        blueprint: parsedBlueprint,
        targetDomain: targetDomain.trim() || undefined,
        ownerEmail: ownerEmail.trim() || undefined,
        mode: importMode,
        sections: selectedSections,
      });
    },
    onSuccess: (res) => {
      setImportResult(res);
      void qc.invalidateQueries({ queryKey: ['monitoring', 'cloudflare'] });
      if (res.ok) {
        toast.success('Blueprint aplicado com sucesso na Cloudflare!');
      } else {
        toast.warning(`Blueprint aplicado com ${res.errors.length} erro(s) parcial(is). Confira o relatório.`);
      }
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao importar blueprint.');
    },
  });

  const handleDownloadJson = () => {
    if (!exported) return;
    const blob = new Blob([JSON.stringify(exported.blueprint, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exported.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível acessar a área de transferência.');
    }
  };

  const parseAndPreview = (text: string) => {
    setRawInput(text);
    setImportResult(null);
    if (!text.trim()) {
      setParsedBlueprint(null);
      setPreview(null);
      return;
    }
    try {
      const json = JSON.parse(text) as unknown;
      const result = CloudflareBlueprintSchema.safeParse(json);
      if (!result.success) {
        toast.error('JSON inválido: não corresponde ao formato Cloudflare Blueprint v1.');
        return;
      }
      setParsedBlueprint(result.data);
      previewMutation.mutate(result.data);
    } catch {
      toast.error('JSON malformado. Verifique o conteúdo colado.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      parseAndPreview(String(reader.result ?? ''));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const toggleSection = (id: CloudflareBlueprintSection) => {
    setSelectedSections((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );
  };

  const countForSection = (id: CloudflareBlueprintSection): number => {
    if (!preview) return 0;
    switch (id) {
      case 'tunnelRoutes':
        return preview.counts.tunnelRoutes;
      case 'dnsRecords':
        return preview.counts.dnsRecords;
      case 'zoneSettings':
        return preview.counts.zoneSettingsFields;
      case 'accessApps':
        return preview.counts.accessApps;
      case 'firewallRules':
        return preview.counts.firewallRules;
      case 'wafRules':
        return preview.counts.wafRules;
    }
  };

  if (!apiConfigured) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        Configure o Token da Cloudflare API na aba &quot;Config API&quot; para exportar ou importar
        blueprints completos em JSON.
      </p>
    );
  }

  return (
    <div className="space-y-6 text-xs">
      {/* BLOCO 1: EXPORTAR */}
      <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <FileJson className="h-4 w-4 text-primary" />
              Exportar Blueprint JSON (desta conta)
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Extrai rotas do Tunnel (incluindo <code>originRequest</code> e catch-all), DNS, Zone
              Settings (SSL/HTTPS/HTTP3/Brotli/TLS), Access Zero Trust, Firewall e regras WAF.
              Nunca inclui API Token, Account ID, Zone ID, Tunnel ID ou AUD.
            </p>
          </div>
          <Button
            size="sm"
            disabled={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
          >
            {exportMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Extrair &amp; Gerar JSON
          </Button>
        </div>

        <div className="flex flex-wrap gap-5 pt-1">
          <label className="flex cursor-pointer items-center gap-2">
            <Switch checked={templatizeDomain} onCheckedChange={setTemplatizeDomain} />
            <span>
              Templatizar domínio e túnel (<code>{'{{DOMAIN}}'}</code> /{' '}
              <code>{'{{TUNNEL_TARGET}}'}</code>)
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <Switch checked={anonymizeEmails} onCheckedChange={setAnonymizeEmails} />
            <span>
              Anonimizar e-mails do Access (<code>{'{{OWNER_EMAIL}}'}</code>)
            </span>
          </label>
        </div>

        {exported && (
          <div className="space-y-3 border-t pt-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'Rotas Tunnel', value: exported.blueprint.tunnel.routes.length },
                { label: 'DNS', value: exported.blueprint.dnsRecords.length },
                {
                  label: 'Zone Settings',
                  value: exported.blueprint.zoneSettings
                    ? Object.values(exported.blueprint.zoneSettings).filter((v) => v !== undefined).length
                    : 0,
                },
                { label: 'Access Apps', value: exported.blueprint.accessApps.length },
                { label: 'Firewall IP', value: exported.blueprint.firewallRules.length },
                { label: 'WAF Rules', value: exported.blueprint.wafRules.length },
              ].map((stat) => (
                <div key={stat.label} className="rounded-md border bg-card px-2.5 py-2">
                  <div className="text-[10px] text-muted-foreground">{stat.label}</div>
                  <div className="font-mono text-base font-semibold tabular-nums">{stat.value}</div>
                </div>
              ))}
            </div>

            {exported.blueprint.warnings.length > 0 && (
              <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-600 dark:text-amber-300">
                {exported.blueprint.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={handleDownloadJson}>
                <Download className="h-3.5 w-3.5" />
                Baixar {exported.fileName}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void handleCopyText(JSON.stringify(exported.blueprint, null, 2), 'JSON')
                }
              >
                <Copy className="h-3.5 w-3.5" />
                Copiar JSON
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowRawJson((v) => !v)}
              >
                <Eye className="h-3.5 w-3.5" />
                {showRawJson ? 'Ocultar JSON' : 'Visualizar JSON'}
              </Button>
            </div>

            {showRawJson && (
              <pre className="max-h-72 overflow-auto rounded-md border bg-background p-3 font-mono text-[11px] leading-relaxed">
                {JSON.stringify(exported.blueprint, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* BLOCO 2: IMPORTAR */}
      <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Upload className="h-4 w-4 text-primary" />
            Importar Blueprint JSON (para esta conta)
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Carregue o arquivo <code>.json</code> exportado da outra VM para aplicar tudo aqui,
            trocando automaticamente domínio, túnel e e-mail. Requer <strong>Owner + PIN</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            Carregar arquivo .json
          </Button>
          {rawInput && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setRawInput('');
                setParsedBlueprint(null);
                setPreview(null);
                setImportResult(null);
              }}
            >
              Limpar
            </Button>
          )}
        </div>

        <textarea
          rows={5}
          value={rawInput}
          onChange={(e) => setRawInput(e.target.value)}
          placeholder="Ou cole aqui o conteúdo do cloudflare-blueprint-*.json..."
          className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-[11px]"
        />

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">Domínio de destino</label>
            <Input
              value={targetDomain}
              onChange={(e) => setTargetDomain(e.target.value)}
              placeholder={zoneName || 'dominio-do-amigo.com'}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">E-mail proprietário (Access)</label>
            <Input
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder={session?.email || 'amigo@email.com'}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium text-muted-foreground">Modo de importação</label>
            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value === 'replace' ? 'replace' : 'merge')}
              className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="merge">Mesclar (seguro — mantém extras)</option>
              <option value="replace">Substituir rotas e WAF</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!rawInput.trim() || previewMutation.isPending}
            onClick={() => parseAndPreview(rawInput)}
          >
            {previewMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
            Validar &amp; Gerar Prévia
          </Button>
        </div>

        {preview && (
          <div className="space-y-3 border-t pt-3">
            <div className="rounded-md border bg-card p-3 font-mono text-[11px] leading-relaxed">
              <div>
                Domínio resolvido: <strong className="text-foreground">{preview.resolvedDomain}</strong>
              </div>
              <div>
                Alvo do Tunnel: <strong className="text-foreground">{preview.resolvedTunnelTarget}</strong>
              </div>
              <div>
                E-mail Access: <strong className="text-foreground">{preview.resolvedOwnerEmail}</strong>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium text-muted-foreground">
                Escolha o que aplicar na Cloudflare:
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {SECTION_LABELS.map((sec) => {
                  const checked = selectedSections.includes(sec.id);
                  const count = countForSection(sec.id);
                  return (
                    <label
                      key={sec.id}
                      className="flex cursor-pointer items-start gap-2 rounded-md border bg-card p-2.5"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSection(sec.id)}
                        className="mt-0.5 accent-primary"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2 font-medium text-foreground">
                          <span>{sec.label}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">{count}</span>
                        </span>
                        <span className="block text-[10px] text-muted-foreground">{sec.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {preview.tunnelRoutes.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Prévia das rotas do Tunnel resolvidas:
                </div>
                <div className="max-h-40 overflow-auto rounded-md border bg-background p-2 font-mono text-[11px]">
                  {preview.tunnelRoutes.map((r, i) => (
                    <div key={`${r.hostname}-${i}`} className="truncate">
                      https://{r.hostname}
                      {r.path ?? ''} → {r.service}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <Button
              type="button"
              size="sm"
              disabled={selectedSections.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate()}
            >
              {importMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Aplicar Blueprint na Cloudflare (Owner + PIN)
            </Button>
          </div>
        )}

        {importResult && (
          <div className="space-y-2.5 rounded-md border bg-card p-3">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              {importResult.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <TriangleAlert className="h-4 w-4 text-amber-500" />
              )}
              Relatório de Importação ({importResult.resolvedDomain})
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] sm:grid-cols-3">
              <div>Rotas Tunnel: {importResult.summary.tunnelRoutesApplied}</div>
              <div>DNS criados: {importResult.summary.dnsCreated}</div>
              <div>DNS pulados: {importResult.summary.dnsSkipped}</div>
              <div>Zone Settings: {importResult.summary.zoneSettingsUpdated}</div>
              <div>Access Apps: {importResult.summary.accessAppsApplied}</div>
              <div>Firewall criados: {importResult.summary.firewallCreated}</div>
              <div>Firewall pulados: {importResult.summary.firewallSkipped}</div>
              <div>WAF aplicadas: {importResult.summary.wafApplied}</div>
            </div>

            {importResult.createdAccessAuds.length > 0 && (
              <div className="space-y-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 p-2.5">
                <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  AUD(s) do Access gerados (use no CF_ACCESS_AUD do .env):
                </div>
                {importResult.createdAccessAuds.map((item) => (
                  <div
                    key={item.aud}
                    className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
                  >
                    <span className="truncate">
                      {item.name} ({item.domain}) {item.isPanelApp ? '— Painel' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(item.aud, 'AUD')}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border bg-background px-2 py-0.5 hover:bg-accent"
                    >
                      <Copy className="h-3 w-3" />
                      {item.aud.slice(0, 12)}…
                    </button>
                  </div>
                ))}
              </div>
            )}

            {importResult.warnings.length > 0 && (
              <div className="space-y-0.5 text-[11px] text-amber-600 dark:text-amber-300">
                {importResult.warnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}
            {importResult.errors.length > 0 && (
              <div className="space-y-0.5 text-[11px] text-rose-500">
                {importResult.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
