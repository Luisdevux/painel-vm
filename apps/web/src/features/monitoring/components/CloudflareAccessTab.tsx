import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Edit3,
  Loader2,
  Lock,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CloudflareAccessApp, CloudflareTunnelRoute } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { authApi } from '@/features/auth/api/auth.api';
import { monitoringApi } from '../api/monitoring.api';

interface Props {
  apiConfigured: boolean;
  tunnelRoutes: CloudflareTunnelRoute[];
}

export function CloudflareAccessTab({ apiConfigured, tunnelRoutes }: Props) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: panelUsers } = useQuery({
    queryKey: queryKeys.auth.allowedEmails,
    queryFn: authApi.listAllowedEmails,
    staleTime: 30_000,
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [sessionDuration, setSessionDuration] = useState<'1h' | '6h' | '12h' | '24h' | '72h' | '168h' | '720h'>('24h');
  const [emailsText, setEmailsText] = useState('');
  const [domainsText, setDomainsText] = useState('');

  const appsQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareAccessApps,
    queryFn: monitoringApi.getCloudflareAccessApps,
    enabled: apiConfigured,
    staleTime: 30_000,
  });

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDomain('');
    setSessionDuration('24h');
    setEmailsText('');
    setDomainsText('');
  };

  const loadForEdit = (app: CloudflareAccessApp) => {
    setEditingId(app.id);
    setName(app.name);
    setDomain(app.domain);
    const valid = ['1h', '6h', '12h', '24h', '72h', '168h', '720h'] as const;
    setSessionDuration(
      valid.includes(app.sessionDuration as (typeof valid)[number])
        ? (app.sessionDuration as (typeof valid)[number])
        : '24h',
    );
    setEmailsText(app.allowedEmails.join(', '));
    setDomainsText(app.allowedEmailDomains.join(', '));
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const allowedEmails = emailsText
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.includes('@'));
      const allowedEmailDomains = domainsText
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
        .filter((s) => s.includes('.'));

      const payload = {
        name: name.trim(),
        domain: domain.trim(),
        sessionDuration,
        allowedEmails,
        allowedEmailDomains,
      };
      return editingId
        ? monitoringApi.updateCloudflareAccessApp(editingId, payload)
        : monitoringApi.createCloudflareAccessApp(payload);
    },
    onSuccess: (saved) => {
      toast.success(
        editingId
          ? `Política Access atualizada para ${saved.domain}.`
          : `Domínio ${saved.domain} protegido com Cloudflare Access!`,
      );
      resetForm();
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareAccessApps });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar app Access.'),
  });

  const deleteMutation = useMutation({
    mutationFn: monitoringApi.deleteCloudflareAccessApp,
    onSuccess: (_res, deletedId) => {
      if (editingId === deletedId) resetForm();
      toast.success('Proteção Cloudflare Access removida.');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareAccessApps });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover app Access.'),
  });

  if (!apiConfigured) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
        Configure o API Token na aba <strong>Config API</strong> para proteger subdomínios com login Cloudflare Access (Zero Trust).
      </p>
    );
  }

  if (appsQuery.isError) {
    return (
      <QueryErrorCard
        error={appsQuery.error}
        title="Erro ao consultar aplicativos Cloudflare Access"
        onRetry={() => void appsQuery.refetch()}
        isRetrying={appsQuery.isFetching}
      />
    );
  }

  if (appsQuery.isLoading || !appsQuery.data) {
    return <Skeleton className="h-44 w-full" />;
  }

  if (appsQuery.data.permissionError) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1">
          <p className="font-semibold">Permissão adicional necessária no Token Cloudflare</p>
          <p>{appsQuery.data.permissionError}</p>
        </div>
      </div>
    );
  }

  const apps = appsQuery.data.apps;
  const panelEmailList = (panelUsers?.emails ?? []).map((u) => u.email);

  return (
    <div className="space-y-4 text-xs">
      {/* Formulário criar/editar proteção Access */}
      <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              {editingId ? 'Editar Proteção Cloudflare Access' : 'Proteger Domínio com Login SSO (Zero Trust)'}
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Exige autenticação por e-mail na borda da Cloudflare antes de liberar acesso ao serviço (ideal para Grafana, n8n, Adminer, etc.).
            </p>
          </div>
          {editingId && (
            <Button size="sm" variant="ghost" onClick={resetForm}>
              Cancelar edição
            </Button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-12">
          <div className="space-y-1 sm:col-span-4">
            <label className="text-[11px] font-medium text-muted-foreground">Nome do Aplicativo</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Grafana Monitoramento"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1 sm:col-span-5">
            <label className="text-[11px] font-medium text-muted-foreground">Domínio / Subdomínio</label>
            <Input
              list="cf-tunnel-hostnames"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="app.seudominio.com"
              className="h-8 font-mono text-xs"
            />
            <datalist id="cf-tunnel-hostnames">
              {Array.from(new Set(tunnelRoutes.map((r) => r.hostname))).map((hostname) => (
                <option key={hostname} value={hostname} />
              ))}
            </datalist>
          </div>
          <div className="space-y-1 sm:col-span-3">
            <label className="text-[11px] font-medium text-muted-foreground">Duração da Sessão</label>
            <select
              value={sessionDuration}
              onChange={(e) => setSessionDuration(e.target.value as typeof sessionDuration)}
              className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs"
            >
              <option value="1h">1 hora</option>
              <option value="6h">6 horas</option>
              <option value="12h">12 horas</option>
              <option value="24h">24 horas</option>
              <option value="72h">3 dias</option>
              <option value="168h">7 dias</option>
              <option value="720h">30 dias</option>
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-muted-foreground">
                E-mails Autorizados (separados por vírgula)
              </label>
              {panelEmailList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEmailsText(panelEmailList.join(', '))}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
                >
                  <Users className="h-3 w-3" /> Usar e-mails do painel ({panelEmailList.length})
                </button>
              )}
            </div>
            <Input
              value={emailsText}
              onChange={(e) => setEmailsText(e.target.value)}
              placeholder="admin@exemplo.com, dev@exemplo.com"
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Domínios de E-mail Liberados (opcional)
            </label>
            <Input
              value={domainsText}
              onChange={(e) => setDomainsText(e.target.value)}
              placeholder="minhaempresa.com (libera qualquer @minhaempresa.com)"
              className="h-8 font-mono text-xs"
            />
          </div>
        </div>

        <Button
          size="sm"
          disabled={!name.trim() || !domain.trim() || (!emailsText.trim() && !domainsText.trim()) || saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          {saveMutation.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          {editingId ? 'Salvar Política Access (PIN)' : 'Proteger Domínio com Access (PIN)'}
        </Button>
      </div>

      {/* Lista de Apps protegidos */}
      {apps.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">
          Nenhum aplicativo protegido por Cloudflare Access encontrado nesta conta.
        </p>
      ) : (
        <div className="grid items-start gap-3 md:grid-cols-2">
          {apps.map((app) => (
            <div
              key={app.id}
              className={`space-y-2 rounded-lg border bg-card p-3.5 ${
                app.isCurrentPanel ? 'border-emerald-500/40 ring-1 ring-emerald-500/15' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="truncate font-semibold">{app.name}</span>
                    {app.isCurrentPanel && (
                      <Badge variant="success" className="text-[10px]">
                        Este Painel
                      </Badge>
                    )}
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {app.sessionDuration}
                    </Badge>
                    {app.scope === 'zone' && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        Zona
                      </Badge>
                    )}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-primary">
                    {app.domain}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Editar política"
                    onClick={() => loadForEdit(app)}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-rose-500"
                    title="Remover proteção Access (PIN)"
                    disabled={deleteMutation.isPending}
                    onClick={async () => {
                      const msg = app.isCurrentPanel
                        ? `ATENÇÃO: "${app.name}" (${app.domain}) é o aplicativo Cloudflare Access que protege ESTE PRÓPRIO PAINEL! Removê-lo desativará o login Zero Trust deste servidor. Tem certeza absoluta?`
                        : `Remover a proteção Cloudflare Access de "${app.domain}"? O domínio ficará público na internet.`;
                      if (await confirm(msg)) {
                        deleteMutation.mutate(app.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1 pt-1">
                {app.allowedEmails.map((em) => (
                  <Badge key={em} variant="secondary" className="font-mono text-[10px]">
                    {em}
                  </Badge>
                ))}
                {app.allowedEmailDomains.map((dom) => (
                  <Badge key={dom} variant="info" className="font-mono text-[10px]">
                    @{dom}
                  </Badge>
                ))}
                {app.allowedEmails.length === 0 && app.allowedEmailDomains.length === 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    {app.policyCount} política(s) configurada(s) no Zero Trust
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
