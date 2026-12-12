import { useEffect, useState, type FormEvent } from 'react';
import {
  Cloud,
  Copy,
  ExternalLink,
  Radio,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  usePublishStatusPageMutation,
  useStatusPageContext,
  useUnpublishStatusPageMutation,
  useUpdateStatusPageConfigMutation,
} from '../hooks/use-monitoring';

type ProxyGuideTab = 'caddy' | 'nginx' | 'traefik';

export function StatusPageSettingsCard({ publicVisibleCount }: { publicVisibleCount: number }) {
  const confirm = useConfirm();
  const ctxQuery = useStatusPageContext();
  const saveStatusPage = useUpdateStatusPageConfigMutation();
  const publishCf = usePublishStatusPageMutation();
  const unpublishCf = useUnpublishStatusPageMutation();

  const ctx = ctxQuery.data;
  const cfg = ctx?.config;

  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [spEnabled, setSpEnabled] = useState(false);
  const [spTitle, setSpTitle] = useState('Status dos Serviços');
  const [spSubtitle, setSpSubtitle] = useState('Monitoramento contínuo de disponibilidade e latência.');
  const [spMessage, setSpMessage] = useState('');
  const [spShowIncidents, setSpShowIncidents] = useState(true);
  const [spShowServiceHosts, setSpShowServiceHosts] = useState(false);

  // Domínio dedicado: modo prefixo `status.` + domínio base OU hostname livre completo
  const [customFullHostMode, setCustomFullHostMode] = useState(false);
  const [baseDomainInput, setBaseDomainInput] = useState('');
  const [fullHostInput, setFullHostInput] = useState('');
  const [createDnsCname, setCreateDnsCname] = useState(true);
  const [proxyTab, setProxyTab] = useState<ProxyGuideTab>('caddy');

  useEffect(() => {
    if (!ctx || dirty) return;
    setSpEnabled(ctx.config.enabled);
    setSpTitle(ctx.config.title);
    setSpSubtitle(ctx.config.subtitle);
    setSpMessage(ctx.config.customMessage ?? '');
    setSpShowIncidents(ctx.config.showIncidentHistory);
    setSpShowServiceHosts(ctx.config.showServiceHosts);

    const existingHost = ctx.config.publicHost;
    if (existingHost) {
      setFullHostInput(existingHost);
      if (existingHost.startsWith('status.')) {
        setBaseDomainInput(existingHost.slice('status.'.length));
        setCustomFullHostMode(false);
      } else {
        setCustomFullHostMode(true);
      }
    } else if (ctx.suggestedBaseDomain) {
      setBaseDomainInput(ctx.suggestedBaseDomain);
      setFullHostInput(ctx.suggestedStatusHost ?? `status.${ctx.suggestedBaseDomain}`);
      setCustomFullHostMode(false);
    }
  }, [ctx, dirty]);

  const effectiveHostname = (() => {
    if (customFullHostMode) {
      return fullHostInput.trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    }
    const cleanBase = baseDomainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, '')
      .replace(/^status\./i, '')
      .replace(/\/.*$/, '');
    return cleanBase ? `status.${cleanBase}` : '';
  })();

  const handleSaveConfig = (e: FormEvent) => {
    e.preventDefault();
    saveStatusPage.mutate(
      {
        enabled: spEnabled,
        publicHost: effectiveHostname || null,
        title: spTitle.trim() || 'Status dos Serviços',
        subtitle: spSubtitle.trim(),
        customMessage: spMessage.trim() ? spMessage.trim() : null,
        showIncidentHistory: spShowIncidents,
        showServiceHosts: spShowServiceHosts,
      },
      { onSuccess: () => setDirty(false) },
    );
  };

  const handlePublishCloudflare = () => {
    if (!effectiveHostname) {
      toast.error('Informe o domínio base (ex.: seudominio.com) para publicar status.<dominio>.');
      return;
    }
    publishCf.mutate(
      {
        hostname: effectiveHostname,
        createDnsCname,
      },
      { onSuccess: () => setDirty(false) },
    );
  };

  const copySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const sampleHost = effectiveHostname || ctx?.suggestedStatusHost || 'status.seudominio.com';
  const port = ctx?.localListenPort ?? 3005;

  const proxySnippets: Record<ProxyGuideTab, string> = {
    caddy: `${sampleHost} {\n  reverse_proxy 127.0.0.1:${port} {\n    header_up Host {host}\n  }\n}`,
    nginx: `server {\n  listen 80;\n  server_name ${sampleHost};\n\n  location / {\n    proxy_pass http://127.0.0.1:${port};\n    proxy_set_header Host $host;\n    proxy_set_header X-Real-IP $remote_addr;\n    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n    proxy_set_header X-Forwarded-Proto $scheme;\n  }\n}\n# Depois gere HTTPS automático com:\n# sudo certbot --nginx -d ${sampleHost}`,
    traefik: `apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: status-page-public\n  namespace: tools\nspec:\n  rules:\n    - host: ${sampleHost}\n      http:\n        paths:\n          - path: /\n            pathType: Prefix\n            backend:\n              service:\n                name: vmcontrol-service\n                port:\n                  number: 80`,
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <Radio className="h-4 w-4 text-sky-500" />
            Status Page Pública
            <Badge variant={cfg?.enabled ? 'success' : 'secondary'}>
              {cfg?.enabled ? 'Ativa' : 'Desativada'}
            </Badge>
            {cfg?.publicHost && (
              <Badge variant="outline" className="gap-1 border-emerald-500/40 font-mono text-[10px] text-emerald-500">
                <ShieldCheck className="h-3 w-3" /> {cfg.publicHost}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            Publique uma página pública isolada para os serviços marcados como públicos abaixo ({publicVisibleCount} selecionado{publicVisibleCount === 1 ? '' : 's'}).
          </CardDescription>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
            {open ? 'Ocultar opções' : 'Configurar & Publicar'}
          </Button>
          {cfg?.publicHost && cfg.enabled ? (
            <Button size="sm" variant="default" asChild>
              <a href={`https://${cfg.publicHost}`} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Abrir {cfg.publicHost}
              </a>
            </Button>
          ) : (
            <Button size="sm" variant="outline" asChild>
              <a href="/status" target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Prévia /status
              </a>
            </Button>
          )}
        </div>
      </CardHeader>

      {open && (
        <CardContent className="space-y-5 border-t pt-4">
          {/* Garantia de isolamento hermético */}
          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5 text-xs">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            <div className="space-y-0.5">
              <p className="font-semibold text-emerald-600 dark:text-emerald-300">
                Isolamento hermético no subdomínio público (Zero exposição do painel)
              </p>
              <p className="text-[11px] text-muted-foreground">
                No subdomínio dedicado, o servidor entrega <strong>apenas HTML independente</strong> + <code className="font-mono">/api/public/status</code> com CSP estrita por nonce e <code className="font-mono">noindex</code>. Nenhum bundle JS/CSS, rota administrativa, cookie, WebSocket ou API do painel existe nesse host — qualquer outro caminho ou método retorna <code className="font-mono">404</code> opaco.
              </p>
            </div>
          </div>

          {/* Bloco 1: Subdomínio dedicado + Publicação 1-clique Cloudflare */}
          <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <Cloud className="h-4 w-4 text-sky-500" />
                Subdomínio Dedicado da Status Page
              </div>
              <button
                type="button"
                className="text-[11px] text-primary hover:underline"
                onClick={() => setCustomFullHostMode((v) => !v)}
              >
                {customFullHostMode ? 'Usar prefixo status.' : 'Usar subdomínio personalizado'}
              </button>
            </div>

            {!customFullHostMode ? (
              <div className="space-y-1">
                <label htmlFor="sp-base-domain" className="text-[11px] font-medium text-muted-foreground">
                  Domínio base (o prefixo <code className="font-mono">status.</code> é adicionado automaticamente)
                </label>
                <div className="flex items-center">
                  <span className="inline-flex h-9 items-center rounded-l-md border border-r-0 border-input bg-muted px-2.5 font-mono text-xs text-muted-foreground">
                    status.
                  </span>
                  <Input
                    id="sp-base-domain"
                    value={baseDomainInput}
                    onChange={(e) => {
                      setDirty(true);
                      setBaseDomainInput(e.target.value);
                    }}
                    placeholder="seudominio.com"
                    className="rounded-l-none font-mono text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <label htmlFor="sp-full-host" className="text-[11px] font-medium text-muted-foreground">
                  Hostname completo dedicado (diferente de {ctx?.adminHost ?? 'domínio do painel'})
                </label>
                <Input
                  id="sp-full-host"
                  value={fullHostInput}
                  onChange={(e) => {
                    setDirty(true);
                    setFullHostInput(e.target.value);
                  }}
                  placeholder="uptime.seudominio.com"
                  className="font-mono text-xs"
                />
              </div>
            )}

            {effectiveHostname && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background px-2.5 py-1.5 font-mono text-[11px]">
                <span>
                  Endereço público:{' '}
                  <strong className="text-emerald-500">https://{effectiveHostname}</strong>
                </span>
                {ctx?.cloudflareConfigured && (
                  <span className="text-muted-foreground">
                    Origem Tunnel: {ctx.tunnelServicePreview}
                  </span>
                )}
              </div>
            )}

            {ctx?.cloudflareConfigured ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={createDnsCname}
                    onChange={(e) => setCreateDnsCname(e.target.checked)}
                    className="h-3.5 w-3.5 accent-primary"
                  />
                  Criar registro DNS CNAME automaticamente na Cloudflare
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {cfg?.publicHost && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-rose-500 hover:text-rose-500"
                      disabled={unpublishCf.isPending}
                      onClick={async () => {
                        if (
                          await confirm(
                            `Remover a rota "${cfg.publicHost}" do Cloudflare Tunnel e desvincular o subdomínio da Status Page?`,
                          )
                        ) {
                          unpublishCf.mutate(undefined, { onSuccess: () => setDirty(false) });
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {unpublishCf.isPending ? 'Removendo...' : 'Despublicar'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={publishCf.isPending || !effectiveHostname}
                    onClick={handlePublishCloudflare}
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    {publishCf.isPending
                      ? 'Publicando...'
                      : 'Ativar & Publicar no Cloudflare (PIN)'}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="rounded border border-sky-500/30 bg-sky-500/5 px-2.5 py-2 text-[11px] text-muted-foreground">
                <strong className="text-foreground">Cloudflare API não conectada:</strong> você pode conectar seu token em{' '}
                <strong>Domínios & Cloudflare</strong> para publicar em 1 clique, ou salvar o subdomínio abaixo e configurar um proxy reverso (Caddy, Nginx ou Traefik) usando o guia abaixo.
              </p>
            )}

            {/* Guia para quem não usa Cloudflare Tunnel */}
            <details className="rounded-md border bg-background p-2.5" open={!ctx?.cloudflareConfigured}>
              <summary className="cursor-pointer text-[11px] font-medium text-foreground">
                Como publicar sem Cloudflare Tunnel (DNS + Caddy, Nginx ou Traefik)
              </summary>
              <div className="mt-2.5 space-y-2.5 text-[11px] text-muted-foreground">
                <ol className="list-decimal space-y-1 pl-4">
                  <li>
                    No seu provedor de DNS, crie um registro <code className="font-mono">A</code> apontando{' '}
                    <code className="font-mono text-foreground">{sampleHost}</code> para o IP público desta VM.
                  </li>
                  <li>
                    Preencha o subdomínio acima, ative a Status Page e clique em{' '}
                    <strong>Salvar Configurações (PIN)</strong> para ligar o isolamento estrito de host.
                  </li>
                  <li>
                    Configure seu proxy reverso encaminhando o header{' '}
                    <code className="font-mono text-foreground">Host</code> original para a porta{' '}
                    <code className="font-mono text-foreground">{port}</code>:
                  </li>
                </ol>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1">
                    {(
                      [
                        ['caddy', 'Caddy (HTTPS auto)'],
                        ['nginx', 'Nginx + Certbot'],
                        ['traefik', 'Traefik / K3s'],
                      ] as const
                    ).map(([id, label]) => (
                      <Button
                        key={id}
                        type="button"
                        size="sm"
                        variant={proxyTab === id ? 'default' : 'outline'}
                        className="h-6 px-2 text-[10px]"
                        onClick={() => setProxyTab(id)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => void copySnippet(proxySnippets[proxyTab], `Configuração ${proxyTab}`)}
                  >
                    <Copy className="h-3 w-3" /> Copiar
                  </Button>
                </div>

                <pre className="max-h-48 overflow-auto rounded-md border bg-zinc-950 p-2.5 font-mono text-[10px] leading-relaxed text-emerald-300">
                  {proxySnippets[proxyTab]}
                </pre>
              </div>
            </details>
          </div>

          {/* Bloco 2: Aparência, Privacidade & Ativação */}
          <form onSubmit={handleSaveConfig} className="space-y-3 text-xs">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2">
                <div>
                  <p className="font-medium">Ativar Status Page Pública</p>
                  <p className="text-[11px] text-muted-foreground">
                    Desativada retorna 404 no subdomínio público.
                  </p>
                </div>
                <Switch
                  checked={spEnabled}
                  onCheckedChange={(v) => {
                    setDirty(true);
                    setSpEnabled(v);
                  }}
                  aria-label="Ativar Status Page Pública"
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2">
                <div>
                  <p className="font-medium">Ocultar URLs/domínios dos serviços</p>
                  <p className="text-[11px] text-muted-foreground">
                    Recomendado: exibe apenas o nome amigável do serviço.
                  </p>
                </div>
                <Switch
                  checked={!spShowServiceHosts}
                  onCheckedChange={(hide) => {
                    setDirty(true);
                    setSpShowServiceHosts(!hide);
                  }}
                  aria-label="Ocultar URLs dos serviços na página pública"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="sp-title">
                  Título da página
                </label>
                <Input
                  id="sp-title"
                  value={spTitle}
                  onChange={(e) => {
                    setDirty(true);
                    setSpTitle(e.target.value);
                  }}
                  maxLength={80}
                  placeholder="Status dos Serviços"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="sp-subtitle">
                  Subtítulo
                </label>
                <Input
                  id="sp-subtitle"
                  value={spSubtitle}
                  onChange={(e) => {
                    setDirty(true);
                    setSpSubtitle(e.target.value);
                  }}
                  maxLength={180}
                  placeholder="Monitoramento contínuo de disponibilidade"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="sp-msg">
                Aviso operacional (opcional — ex.: janela de manutenção)
              </label>
              <Input
                id="sp-msg"
                value={spMessage}
                onChange={(e) => {
                  setDirty(true);
                  setSpMessage(e.target.value);
                }}
                maxLength={300}
                placeholder="Deixe vazio para não exibir banner de aviso"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={spShowIncidents}
                  onCheckedChange={(v) => {
                    setDirty(true);
                    setSpShowIncidents(v);
                  }}
                  aria-label="Exibir eventos recentes de falha na página pública"
                />
                Exibir histórico sanitizado de quedas nas últimas 24h
              </label>
              <Button type="submit" size="sm" disabled={saveStatusPage.isPending}>
                <Save className="h-3.5 w-3.5" />
                {saveStatusPage.isPending ? 'Salvando...' : 'Salvar Configurações (PIN)'}
              </Button>
            </div>
          </form>
        </CardContent>
      )}
    </Card>
  );
}
