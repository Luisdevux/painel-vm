import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Flame,
  Loader2,
  Lock,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CloudflareFirewallRuleMode,
  CloudflareFirewallRuleTarget,
  CloudflareSecurityLevel,
  CloudflareSslMode,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { monitoringApi } from '../api/monitoring.api';

const SSL_LABELS: Record<CloudflareSslMode, string> = {
  off: 'Off (Desativado)',
  flexible: 'Flexible (Cloudflare → HTTP)',
  full: 'Full (HTTPS)',
  strict: 'Full (Strict — Recomendado)',
};

const SECURITY_LABELS: Record<CloudflareSecurityLevel, string> = {
  off: 'Desativado',
  essentially_off: 'Praticamente Desligado',
  low: 'Baixo',
  medium: 'Médio (Padrão)',
  high: 'Alto',
  under_attack: 'Sob Ataque (Under Attack Mode)',
};

const FW_MODE_META: Record<string, { label: string; variant: 'destructive' | 'warning' | 'success' | 'secondary' }> = {
  block: { label: 'Bloquear', variant: 'destructive' },
  managed_challenge: { label: 'Desafio Gerenciado', variant: 'warning' },
  challenge: { label: 'Desafio Interativo', variant: 'warning' },
  js_challenge: { label: 'JS Challenge', variant: 'warning' },
  whitelist: { label: 'Permitir (Whitelist)', variant: 'success' },
};

export function CloudflareEdgeControlTab({ apiConfigured }: { apiConfigured: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();

  const [purgeUrlsText, setPurgeUrlsText] = useState('');
  const [fwMode, setFwMode] = useState<CloudflareFirewallRuleMode>('block');
  const [fwTarget, setFwTarget] = useState<CloudflareFirewallRuleTarget>('ip');
  const [fwValue, setFwValue] = useState('');
  const [fwNotes, setFwNotes] = useState('');

  const settingsQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareZoneSettings,
    queryFn: monitoringApi.getCloudflareZoneSettings,
    enabled: apiConfigured,
    staleTime: 30_000,
  });

  const firewallQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareFirewallRules,
    queryFn: monitoringApi.getCloudflareFirewallRules,
    enabled: apiConfigured,
    staleTime: 30_000,
  });

  const updateSettingsMutation = useMutation({
    mutationFn: monitoringApi.updateCloudflareZoneSettings,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.monitoring.cloudflareZoneSettings, updated);
      toast.success('Configuração da zona Cloudflare atualizada.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar configuração.'),
  });

  const purgeMutation = useMutation({
    mutationFn: monitoringApi.purgeCloudflareCache,
    onSuccess: (res) => {
      toast.success(res.message);
      setPurgeUrlsText('');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao limpar cache Cloudflare.'),
  });

  const createFwMutation = useMutation({
    mutationFn: () =>
      monitoringApi.createCloudflareFirewallRule({
        mode: fwMode,
        target: fwTarget,
        value: fwValue.trim(),
        notes: fwNotes.trim(),
      }),
    onSuccess: (created) => {
      toast.success(`Regra criada na borda: ${created.mode} ${created.value}`);
      setFwValue('');
      setFwNotes('');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareFirewallRules });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar regra de firewall.'),
  });

  const deleteFwMutation = useMutation({
    mutationFn: monitoringApi.deleteCloudflareFirewallRule,
    onSuccess: () => {
      toast.success('Regra de firewall removida da Cloudflare.');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareFirewallRules });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover regra.'),
  });

  const rules = firewallQuery.data?.rules ?? [];
  const fwPagination = usePagination(rules, { defaultPageSize: 10 });

  if (!apiConfigured) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
        Configure o API Token na aba <strong>Config API</strong> para controlar Cache, SSL/TLS, Under Attack e Firewall na borda.
      </p>
    );
  }

  const settings = settingsQuery.data;
  const isUnderAttack = settings?.securityLevel === 'under_attack';

  return (
    <div className="space-y-5 text-xs">
      {/* 1. Cache Purge + Modo Emergência */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border bg-card/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-sky-500" /> Limpeza de Cache (Edge)
              </h4>
              <p className="text-[11px] text-muted-foreground">
                Invalida arquivos estáticos armazenados nos servidores da Cloudflare após um deploy.
              </p>
            </div>
            <Button
              size="sm"
              variant="destructive"
              disabled={purgeMutation.isPending}
              onClick={async () => {
                if (
                  await confirm(
                    'Limpar TODO o cache desta zona na Cloudflare (Purge Everything)?',
                  )
                ) {
                  purgeMutation.mutate({ purgeEverything: true });
                }
              }}
            >
              {purgeMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Flame className="h-3.5 w-3.5" />
              )}
              Limpar Todo Cache (PIN)
            </Button>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">
              Ou limpar URLs específicas (uma por linha, até 30):
            </label>
            <textarea
              rows={3}
              value={purgeUrlsText}
              onChange={(e) => setPurgeUrlsText(e.target.value)}
              placeholder={'https://app.seudominio.com/\nhttps://app.seudominio.com/assets/app.js'}
              className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={purgeMutation.isPending || !purgeUrlsText.trim()}
              onClick={() => {
                const files = purgeUrlsText
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                purgeMutation.mutate({ purgeEverything: false, files });
              }}
            >
              Limpar URLs Informadas (PIN)
            </Button>
          </div>
        </div>

        {/* 2. SSL/TLS, Performance e Under Attack Mode */}
        <div className="space-y-3 rounded-lg border bg-card/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                <Lock className="h-4 w-4 text-emerald-500" /> SSL/TLS, Performance &amp; Emergência
              </h4>
              <p className="text-[11px] text-muted-foreground">
                Ajuste proteções da zona diretamente pela API Cloudflare (exige PIN).
              </p>
            </div>
            {settings && !settings.permissionError && (
              <Button
                size="sm"
                variant={isUnderAttack ? 'destructive' : 'outline'}
                disabled={updateSettingsMutation.isPending}
                onClick={async () => {
                  if (!isUnderAttack) {
                    const ok = await confirm({
                      title: 'Ativar Under Attack Mode na Cloudflare?',
                      description:
                        'Todos os visitantes desta zona receberão um desafio JS/intersticial da Cloudflare antes de acessar os sites/APIs.',
                      confirmLabel: 'Ativar Under Attack',
                    });
                    if (!ok) return;
                  }
                  updateSettingsMutation.mutate({
                    securityLevel: isUnderAttack ? 'medium' : 'under_attack',
                  });
                }}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {isUnderAttack ? 'Desativar Under Attack' : 'Ativar Under Attack'}
              </Button>
            )}
          </div>

          {settingsQuery.isError ? (
            <QueryErrorCard
              error={settingsQuery.error}
              title="Erro ao ler Zone Settings"
              onRetry={() => void settingsQuery.refetch()}
              isRetrying={settingsQuery.isFetching}
            />
          ) : settingsQuery.isLoading || !settings ? (
            <Skeleton className="h-40 w-full" />
          ) : settings.permissionError ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
              {settings.permissionError}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Modo SSL/TLS</label>
                  <select
                    value={settings.ssl}
                    disabled={updateSettingsMutation.isPending}
                    onChange={async (e) => {
                      const nextSsl = e.target.value as CloudflareSslMode;
                      if (nextSsl === 'off') {
                        const ok = await confirm({
                          title: 'Desativar SSL/TLS (Off) nesta zona?',
                          description:
                            'ATENÇÃO: definir SSL como "Off" desativa HTTPS e pode quebrar o acesso ao painel e às aplicações!',
                          confirmLabel: 'Desativar SSL',
                        });
                        if (!ok) return;
                      }
                      updateSettingsMutation.mutate({ ssl: nextSsl });
                    }}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs"
                  >
                    {(Object.keys(SSL_LABELS) as CloudflareSslMode[]).map((k) => (
                      <option key={k} value={k}>
                        {SSL_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Nível de Segurança
                  </label>
                  <select
                    value={settings.securityLevel}
                    disabled={updateSettingsMutation.isPending}
                    onChange={async (e) => {
                      const nextLevel = e.target.value as CloudflareSecurityLevel;
                      if (nextLevel === 'under_attack') {
                        const ok = await confirm({
                          title: 'Ativar Under Attack Mode?',
                          description:
                            'Todos os visitantes verão um desafio de navegador da Cloudflare, o que pode impactar APIs e webhooks externos.',
                          confirmLabel: 'Ativar Under Attack',
                        });
                        if (!ok) return;
                      }
                      updateSettingsMutation.mutate({
                        securityLevel: nextLevel,
                      });
                    }}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs"
                  >
                    {(Object.keys(SECURITY_LABELS) as CloudflareSecurityLevel[]).map((k) => (
                      <option key={k} value={k}>
                        {SECURITY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <div>
                    <div className="font-medium">Modo Desenvolvimento</div>
                    <div className="text-[10px] text-muted-foreground">
                      {settings.developmentMode
                        ? `Ativo (~${Math.ceil(settings.developmentModeRemainingSeconds / 60)} min)`
                        : 'Pausa cache por 3h'}
                    </div>
                  </div>
                  <Switch
                    checked={settings.developmentMode}
                    disabled={updateSettingsMutation.isPending}
                    onCheckedChange={(v) => updateSettingsMutation.mutate({ developmentMode: v })}
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <div>
                    <div className="font-medium">Always Use HTTPS</div>
                    <div className="text-[10px] text-muted-foreground">Redireciona HTTP → HTTPS</div>
                  </div>
                  <Switch
                    checked={settings.alwaysUseHttps}
                    disabled={updateSettingsMutation.isPending}
                    onCheckedChange={(v) => updateSettingsMutation.mutate({ alwaysUseHttps: v })}
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <div>
                    <div className="font-medium">HTTP/3 (QUIC)</div>
                    <div className="text-[10px] text-muted-foreground">Conexões mais rápidas</div>
                  </div>
                  <Switch
                    checked={settings.http3}
                    disabled={updateSettingsMutation.isPending}
                    onCheckedChange={(v) => updateSettingsMutation.mutate({ http3: v })}
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <div>
                    <div className="font-medium">Compressão Brotli</div>
                    <div className="text-[10px] text-muted-foreground">TLS mín. {settings.minTlsVersion}</div>
                  </div>
                  <Switch
                    checked={settings.brotli}
                    disabled={updateSettingsMutation.isPending}
                    onCheckedChange={(v) => updateSettingsMutation.mutate({ brotli: v })}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Firewall / Regras de Acesso IP & País na Borda */}
      <div className="space-y-3 rounded-lg border bg-card/50 p-4">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" /> Firewall / Regras de IP na Borda Cloudflare ({rules.length})
          </h4>
          <p className="text-[11px] text-muted-foreground">
            Bloqueie, desafie ou libere IPs, faixas CIDR ou países antes mesmo do tráfego chegar à sua VM.
          </p>
        </div>

        {firewallQuery.data?.permissionError ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
            {firewallQuery.data.permissionError}
          </div>
        ) : (
          <>
            <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 sm:grid-cols-12">
              <select
                value={fwMode}
                onChange={(e) => setFwMode(e.target.value as CloudflareFirewallRuleMode)}
                className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs sm:col-span-3"
                aria-label="Ação da regra de firewall"
              >
                <option value="block">Bloquear (Block)</option>
                <option value="managed_challenge">Managed Challenge</option>
                <option value="js_challenge">JS Challenge</option>
                <option value="whitelist">Permitir (Whitelist)</option>
              </select>
              <select
                value={fwTarget}
                onChange={(e) => setFwTarget(e.target.value as CloudflareFirewallRuleTarget)}
                className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs sm:col-span-2"
                aria-label="Tipo de alvo"
              >
                <option value="ip">IP</option>
                <option value="ip_range">CIDR</option>
                <option value="country">País (ISO-2)</option>
              </select>
              <Input
                value={fwValue}
                onChange={(e) => setFwValue(e.target.value)}
                placeholder={fwTarget === 'country' ? 'Ex: BR, CN, RU' : fwTarget === 'ip_range' ? '192.0.2.0/24' : '198.51.100.10'}
                className="h-8 font-mono text-xs sm:col-span-3"
              />
              <Input
                value={fwNotes}
                onChange={(e) => setFwNotes(e.target.value)}
                placeholder="Motivo / nota (opcional)"
                className="h-8 text-xs sm:col-span-2"
              />
              <Button
                size="sm"
                className="h-8 sm:col-span-2"
                disabled={!fwValue.trim() || createFwMutation.isPending}
                onClick={() => createFwMutation.mutate()}
              >
                <Plus className="h-3.5 w-3.5" /> Criar (PIN)
              </Button>
            </div>

            {firewallQuery.isError ? (
              <QueryErrorCard
                error={firewallQuery.error}
                title="Erro ao carregar regras de Firewall Cloudflare"
                onRetry={() => void firewallQuery.refetch()}
                isRetrying={firewallQuery.isFetching}
              />
            ) : firewallQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : rules.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">
                Nenhuma regra de IP/País cadastrada nesta zona.
              </p>
            ) : (
              <>
                <div className="space-y-1.5">
                  {fwPagination.pageItems.map((r) => {
                    const meta = FW_MODE_META[r.mode] ?? { label: r.mode, variant: 'secondary' as const };
                    return (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Badge variant={meta.variant} className="text-[10px]">
                            {meta.label}
                          </Badge>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {r.target}
                          </Badge>
                          <span className="font-mono font-semibold">{r.value}</span>
                          {r.notes && (
                            <span className="truncate text-muted-foreground">— {r.notes}</span>
                          )}
                        </div>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          title="Remover regra (PIN)"
                          aria-label={`Remover regra ${r.mode} para ${r.value}`}
                          disabled={deleteFwMutation.isPending}
                          onClick={async () => {
                            if (await confirm(`Remover regra ${r.mode} para ${r.value}?`)) {
                              deleteFwMutation.mutate(r.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <DataTablePagination
                  page={fwPagination.page}
                  pageSize={fwPagination.pageSize}
                  total={fwPagination.total}
                  onPageChange={fwPagination.setPage}
                  onPageSizeChange={fwPagination.setPageSize}
                />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
