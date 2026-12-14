import crypto from 'node:crypto';
import type { PublicStatusPageResponse, PublicStatusService } from '@vmcontrol/shared';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPtBrDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

function statusLabel(status: PublicStatusService['status']): {
  text: string;
  cls: string;
  dotColor: string;
  showBadgeDot: boolean;
} {
  switch (status) {
    case 'operational':
      return { text: 'Operacional', cls: 'st-ok', dotColor: 'bdot-ok', showBadgeDot: true };
    case 'degraded':
      return { text: 'Lento', cls: 'st-warn', dotColor: 'bdot-warn', showBadgeDot: true };
    case 'down':
      return { text: 'Indisponível', cls: 'st-down', dotColor: 'bdot-down', showBadgeDot: true };
    default:
      return { text: 'Aguardando', cls: 'st-unk', dotColor: 'bdot-unk', showBadgeDot: false };
  }
}

function overallMeta(overall: PublicStatusPageResponse['overallStatus']): {
  label: string;
  sublabel: string;
  cls: string;
  dotCls: string;
  iconSvg: string;
} {
  switch (overall) {
    case 'operational':
      return {
        label: 'Todos os sistemas operacionais',
        sublabel: 'Nenhuma anomalia detectada nos serviços monitorados.',
        cls: 'banner-ok',
        dotCls: 'dot-ok',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
      };
    case 'degraded':
      return {
        label: 'Desempenho degradado detectado',
        sublabel: 'Um ou mais serviços estão respondendo com latência elevada.',
        cls: 'banner-warn',
        dotCls: 'dot-warn',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
      };
    case 'outage':
      return {
        label: 'Interrupção parcial ou total em andamento',
        sublabel: 'Um ou mais serviços monitorados estão fora do ar no momento.',
        cls: 'banner-down',
        dotCls: 'dot-down',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/></svg>',
      };
    default:
      return {
        label: 'Coletando telemetria dos serviços',
        sublabel: 'Aguardando as primeiras verificações de disponibilidade.',
        cls: 'banner-unk',
        dotCls: 'dot-unk',
        iconSvg:
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></svg>',
      };
  }
}

function computeSummaryStats(services: PublicStatusService[]): {
  avg24h: string;
  avg7d: string;
  avgLatency: string;
} {
  const u24 = services
    .map((s) => s.uptime24hPercent)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const u7d = services
    .map((s) => s.sla7dPercent)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const lats = services
    .map((s) => s.latencyMs)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const fmtPct = (arr: number[]) =>
    arr.length > 0
      ? `${(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2).replace(/\.00$/, '')}%`
      : '—';
  const avgLatency =
    lats.length > 0 ? `${Math.round(lats.reduce((a, b) => a + b, 0) / lats.length)} ms` : '—';

  return {
    avg24h: fmtPct(u24),
    avg7d: fmtPct(u7d),
    avgLatency,
  };
}

export function renderStatusFaviconSvg(overall: PublicStatusPageResponse['overallStatus']): string {
  const fill =
    overall === 'operational'
      ? '#10b981'
      : overall === 'degraded'
        ? '#f59e0b'
        : overall === 'outage'
          ? '#f43f5e'
          : '#71717a';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#09090b"/><circle cx="16" cy="16" r="8" fill="${fill}"/></svg>`;
}

/**
 * Renderiza uma Status Page HTML5 100% autocontida e visualmente idêntica à rota /status
 * (mesmo design system shadcn/ui Zinc, paleta oklch, tema escuro padrão e tipografia Inter + JetBrains Mono),
 * mantendo isolamento hermético total no subdomínio dedicado (ex.: status.seudominio.com).
 *
 * Segurança (Defense-in-Depth):
 * - ZERO bundles/rotas/strings/cookies do painel administrativo
 * - CSP estrita com nonce criptográfico por requisição
 * - Auto-atualização a cada 60s via DOM APIs seguras (sem innerHTML)
 */
export function renderStandaloneStatusPageHtml(data: PublicStatusPageResponse): {
  html: string;
  nonce: string;
  csp: string;
} {
  const nonce = crypto.randomBytes(16).toString('base64');
  const csp = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}' https://fonts.googleapis.com`,
    'font-src https://fonts.gstatic.com',
    `script-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "img-src 'self' data:",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const banner = overallMeta(data.overallStatus);
  const onlineCount = data.services.filter((s) => s.status === 'operational').length;
  const stats = computeSummaryStats(data.services);

  const servicesHtml =
    data.services.length === 0
      ? `<div class="card empty">Nenhum serviço marcado como público até o momento.</div>`
      : data.services
          .map((svc) => {
            const st = statusLabel(svc.status);
            const barsHtml = svc.bars
              .map(
                (b) =>
                  `<div class="bar ${b.ok ? 'bar-ok' : 'bar-down'}" title="${escapeHtml(
                    `${formatPtBrDate(b.ts)} · ${b.ok ? 'Operacional' : 'Falha'} · ${b.latencyMs}ms`,
                  )}"></div>`,
              )
              .join('');

            const oldestLabel = svc.bars[0]?.ts ? formatPtBrDate(svc.bars[0].ts) : 'Início';

            return `<article class="card svc-card">
              <div class="svc-head">
                <div class="svc-meta">
                  <div class="svc-title-row">
                    <span class="svc-dot ${st.cls}"></span>
                    <span class="svc-name">${escapeHtml(svc.name)}</span>
                    <span class="badge ${st.cls}">${
                      st.showBadgeDot ? `<span class="badge-dot ${st.dotColor}"></span>` : ''
                    }${escapeHtml(st.text)}</span>
                  </div>
                  ${
                    svc.displayHost
                      ? `<p class="svc-host mono">${escapeHtml(svc.displayHost)}</p>`
                      : ''
                  }
                </div>
                <div class="svc-metrics">
                  <div class="metric-cell">
                    <div class="metric-k">Latência</div>
                    <div class="metric-v mono">${svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}</div>
                  </div>
                  <div class="metric-cell">
                    <div class="metric-k">24h</div>
                    <div class="metric-v mono">${svc.uptime24hPercent != null ? `${svc.uptime24hPercent}%` : '—'}</div>
                  </div>
                  <div class="metric-cell">
                    <div class="metric-k">SLA 7d</div>
                    <div class="metric-v mono">${svc.sla7dPercent != null ? `${svc.sla7dPercent}%` : '—'}</div>
                  </div>
                </div>
              </div>
              ${
                barsHtml
                  ? `<div class="bars-block">
                      <div class="bars" role="img" aria-label="Histórico de ${escapeHtml(svc.name)}">${barsHtml}</div>
                      <div class="bars-legend">
                        <span class="mono">${escapeHtml(oldestLabel)}</span>
                        <span class="legend-line"></span>
                        <span>Agora</span>
                      </div>
                    </div>`
                  : ''
              }
            </article>`;
          })
          .join('\n');

  const incidentsHtml =
    data.incidents.length === 0
      ? ''
      : `<section class="section">
          <div class="sec-head">
            <h2>Eventos Recentes</h2>
            <span class="sec-hint">Últimas 24 horas</span>
          </div>
          <div class="card inc-list">
            ${data.incidents
              .map(
                (inc) => `<div class="inc-row">
                  <div class="inc-main">
                    <span class="inc-dot"></span>
                    <div class="inc-text">
                      <span class="inc-svc">${escapeHtml(inc.serviceName)}</span>
                      <span class="inc-sep">·</span>
                      <span class="muted">${escapeHtml(inc.summary)}</span>
                    </div>
                  </div>
                  <span class="inc-time mono muted">${escapeHtml(formatPtBrDate(inc.ts))}</span>
                </div>`,
              )
              .join('\n')}
          </div>
        </section>`;

  const maintenanceHtml = data.activeMaintenance
    ? `<div class="maint-banner">
        <svg class="notice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
        <div class="maint-text">
          <strong>Manutenção programada em andamento</strong> — ${escapeHtml(data.activeMaintenance.reason)}
          <span class="maint-until mono">(previsão até ${escapeHtml(formatPtBrDate(data.activeMaintenance.endsAt))})</span>
        </div>
      </div>`
    : '';

  const noticeHtml = data.customMessage
    ? `<div class="notice">
        <svg class="notice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        <span class="notice-text">${escapeHtml(data.customMessage)}</span>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#09090b" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <title>${escapeHtml(data.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style nonce="${nonce}">
    /* Tokens idênticos ao apps/web/src/index.css (shadcn/ui Zinc) */
    :root {
      --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
      --radius: 0.625rem;
      --radius-lg: var(--radius);
      --radius-xl: calc(var(--radius) + 4px);

      --background: oklch(0.99 0 0);
      --foreground: oklch(0.145 0.004 285.823);
      --card: oklch(1 0 0);
      --card-foreground: oklch(0.145 0.004 285.823);
      --secondary: oklch(0.967 0.001 286.375);
      --secondary-foreground: oklch(0.21 0.006 285.885);
      --muted: oklch(0.967 0.001 286.375);
      --muted-foreground: oklch(0.552 0.016 285.938);
      --accent: oklch(0.967 0.001 286.375);
      --border: oklch(0.92 0.004 286.32);

      --emerald-text: #059669;
      --amber-text: #d97706;
      --rose-text: #e11d48;
      --sky-text: #0c4a6e;
    }

    html.dark {
      color-scheme: dark;
      --background: oklch(0.13 0.005 285.823);
      --foreground: oklch(0.985 0 0);
      --card: oklch(0.165 0.006 285.885);
      --card-foreground: oklch(0.985 0 0);
      --secondary: oklch(0.235 0.006 286.033);
      --secondary-foreground: oklch(0.985 0 0);
      --muted: oklch(0.22 0.006 286.033);
      --muted-foreground: oklch(0.68 0.014 286.067);
      --accent: oklch(0.24 0.008 286.033);
      --border: oklch(0.26 0.008 286.033);

      --emerald-text: #34d399;
      --amber-text: #fbbf24;
      --rose-text: #fda4af;
      --sky-text: #bae6fd;
    }

    *, *::before, *::after {
      box-sizing: border-box;
      border-color: var(--border);
    }
    html, body { max-width: 100%; overflow-x: hidden; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      font-family: var(--font-sans);
      background: var(--background);
      color: var(--foreground);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .mono {
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    .muted { color: var(--muted-foreground); }

    .wrap {
      width: 100%;
      max-width: 56rem; /* max-w-4xl = 896px */
      margin: 0 auto;
      padding-left: 1.5rem;
      padding-right: 1.5rem;
    }

    /* Header — idêntico a PublicStatusPage.tsx */
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      border-bottom: 1px solid var(--border);
      background: color-mix(in oklab, var(--card) 95%, transparent);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .head-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding-top: 1rem;
      padding-bottom: 1rem;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      min-width: 0;
    }
    .brand-dot {
      width: 0.625rem;
      height: 0.625rem;
      border-radius: 9999px;
      flex-shrink: 0;
    }
    .dot-ok { background: #10b981; box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.2); }
    .dot-warn { background: #f59e0b; box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.2); }
    .dot-down { background: #f43f5e; box-shadow: 0 0 0 4px rgba(244, 63, 94, 0.2); }
    .dot-unk { background: var(--muted-foreground); }
    .brand-text { min-width: 0; }
    h1 {
      margin: 0;
      font-size: 1.125rem;
      line-height: 1.35;
      font-weight: 600;
      letter-spacing: -0.025em;
      overflow-wrap: break-word;
    }
    .sub {
      margin: 0.125rem 0 0;
      font-size: 0.75rem;
      color: var(--muted-foreground);
      overflow-wrap: break-word;
    }
    .head-actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .head-actions-right {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .timer-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      border-radius: 9999px;
      border: 1px solid var(--border);
      background: color-mix(in oklab, var(--muted) 50%, transparent);
      padding: 0.25rem 0.625rem;
      font-size: 11px;
      color: var(--muted-foreground);
      white-space: nowrap;
    }
    .timer-pill svg { width: 12px; height: 12px; flex-shrink: 0; }
    .btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      height: 2rem; /* h-8 = Button size="sm" */
      padding: 0 0.75rem;
      border-radius: calc(var(--radius) - 2px);
      border: 1px solid var(--border);
      background: var(--background);
      color: var(--foreground);
      font-family: var(--font-sans);
      font-size: 0.75rem;
      font-weight: 500;
      box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
      cursor: pointer;
      transition: background-color 0.15s ease, color 0.15s ease;
    }
    .btn:hover { background: var(--accent); }
    .btn:disabled { opacity: 0.5; pointer-events: none; }
    .btn-icon { width: 2rem; padding: 0; }
    .btn svg { width: 14px; height: 14px; flex-shrink: 0; }
    html.dark .icon-moon { display: none; }
    html:not(.dark) .icon-sun { display: none; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .spinning svg { animation: spin 0.8s linear infinite; }
    #sp-notice-slot:empty, #sp-incidents-slot:empty { display: none; }

    /* Main */
    main {
      flex: 1;
      padding-top: 1.5rem;
      padding-bottom: 1.5rem;
      display: flex;
      flex-direction: column;
      gap: 1.25rem; /* space-y-5 */
    }

    /* Banner — idêntico a PublicStatusPage.tsx */
    .banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      border-radius: var(--radius-xl);
      border: 1px solid var(--border);
      background: var(--card);
      padding: 1rem 1.25rem;
    }
    .banner-ok {
      border-color: rgba(16, 185, 129, 0.3);
      background: linear-gradient(to bottom, rgba(16, 185, 129, 0.1), var(--card));
    }
    .banner-warn {
      border-color: rgba(245, 158, 11, 0.3);
      background: linear-gradient(to bottom, rgba(245, 158, 11, 0.1), var(--card));
    }
    .banner-down {
      border-color: rgba(244, 63, 94, 0.35);
      background: linear-gradient(to bottom, rgba(244, 63, 94, 0.1), var(--card));
    }
    .banner-left {
      display: flex;
      align-items: center;
      gap: 0.875rem;
      min-width: 0;
    }
    .banner-icon {
      width: 2.5rem;
      height: 2.5rem;
      border-radius: var(--radius-lg);
      border: 1px solid var(--border);
      background: var(--card);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .banner-ok .banner-icon { color: #10b981; border-color: rgba(16, 185, 129, 0.3); }
    .banner-warn .banner-icon { color: #f59e0b; border-color: rgba(245, 158, 11, 0.3); }
    .banner-down .banner-icon { color: #f43f5e; border-color: rgba(244, 63, 94, 0.3); }
    .banner-unk .banner-icon { color: var(--muted-foreground); }
    .banner-icon svg { width: 20px; height: 20px; }
    .banner-text { min-width: 0; }
    .banner-title { font-size: 1rem; font-weight: 600; margin: 0; }
    .banner-sub { font-size: 0.75rem; color: var(--muted-foreground); margin: 0; }
    .banner-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .online-pill {
      display: inline-flex;
      align-items: center;
      border-radius: 9999px;
      border: 1px solid var(--border);
      background: var(--card);
      padding: 0.125rem 0.625rem;
      font-size: 0.75rem;
      font-weight: 500;
      color: var(--foreground);
    }
    .updated-at { font-size: 11px; color: var(--muted-foreground); }

    /* KPI Strip — idêntico a PublicStatusPage.tsx */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.75rem;
    }
    .kpi-card {
      border-radius: var(--radius-xl);
      border: 1px solid var(--border);
      background: var(--card);
      padding: 0.75rem 1rem;
    }
    .kpi-label {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted-foreground);
    }
    .kpi-value {
      margin-top: 0.25rem;
      font-size: 1.125rem;
      font-weight: 600;
    }

    /* Notice */
    .notice {
      display: flex;
      align-items: flex-start;
      gap: 0.625rem;
      border-radius: var(--radius-xl);
      border: 1px solid rgba(14, 165, 233, 0.3);
      background: rgba(14, 165, 233, 0.1);
      padding: 0.75rem 1rem;
      font-size: 0.875rem;
      color: var(--sky-text);
    }
    .notice-icon { width: 16px; height: 16px; margin-top: 2px; flex-shrink: 0; }
    .notice-text { min-width: 0; overflow-wrap: break-word; }

    /* Sections & Cards */
    .section { display: flex; flex-direction: column; gap: 0.75rem; }
    .sec-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .sec-head h2 {
      margin: 0;
      font-size: 0.875rem;
      font-weight: 600;
      letter-spacing: -0.025em;
    }
    .sec-hint { font-size: 11px; color: var(--muted-foreground); }

    .card {
      min-width: 0;
      border-radius: var(--radius-xl);
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--card-foreground);
      box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
      transition: border-color 0.15s ease;
    }
    .empty {
      padding: 2rem 1rem;
      text-align: center;
      font-size: 0.875rem;
      color: var(--muted-foreground);
    }

    /* Service Cards */
    .svc-list { display: flex; flex-direction: column; gap: 0.75rem; }
    .svc-card {
      padding: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.875rem;
    }
    .svc-card:hover { border-color: color-mix(in oklab, var(--foreground) 20%, transparent); }
    .svc-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
    }
    .svc-meta { min-width: 0; flex: 1; }
    .svc-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .svc-dot {
      width: 0.5rem;
      height: 0.5rem;
      border-radius: 9999px;
      flex-shrink: 0;
    }
    .svc-dot.st-ok { background: #10b981; }
    .svc-dot.st-warn { background: #f59e0b; }
    .svc-dot.st-down { background: #f43f5e; }
    .svc-dot.st-unk { background: var(--muted-foreground); }
    .svc-name { font-weight: 600; font-size: 1rem; overflow-wrap: break-word; }
    .svc-host {
      margin: 0.125rem 0 0;
      padding-left: 1rem;
      font-size: 0.75rem;
      color: var(--muted-foreground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Badge — idêntico a components/ui/badge.tsx */
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      white-space: nowrap;
      border-radius: 9999px;
      border: 1px solid transparent;
      padding: 0.125rem 0.625rem;
      font-size: 0.75rem;
      font-weight: 500;
      line-height: 1.25;
    }
    .badge.st-ok {
      border-color: rgba(16, 185, 129, 0.3);
      background: rgba(16, 185, 129, 0.15);
      color: var(--emerald-text);
    }
    .badge.st-warn {
      border-color: rgba(245, 158, 11, 0.3);
      background: rgba(245, 158, 11, 0.15);
      color: var(--amber-text);
    }
    .badge.st-down {
      border-color: rgba(244, 63, 94, 0.3);
      background: rgba(244, 63, 94, 0.15);
      color: var(--rose-text);
    }
    .badge.st-unk {
      border-color: transparent;
      background: var(--secondary);
      color: var(--secondary-foreground);
    }
    .badge-dot {
      width: 0.375rem;
      height: 0.375rem;
      border-radius: 9999px;
      flex-shrink: 0;
    }
    .bdot-ok { background: #34d399; }
    .bdot-warn { background: #fbbf24; }
    .bdot-down { background: #ffffff; }
    .bdot-unk { background: var(--muted-foreground); }

    .svc-metrics {
      display: flex;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .metric-cell {
      border-radius: var(--radius-lg);
      border: 1px solid var(--border);
      background: color-mix(in oklab, var(--muted) 40%, transparent);
      padding: 0.375rem 0.625rem;
      min-width: 74px;
      text-align: right;
    }
    .metric-k {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.025em;
      color: var(--muted-foreground);
    }
    .metric-v {
      font-size: 0.75rem;
      font-weight: 600;
    }

    /* Uptime Bars */
    .bars-block { display: flex; flex-direction: column; gap: 0.375rem; }
    .bars { display: flex; align-items: center; gap: 3px; width: 100%; }
    .bar {
      height: 1.5rem; /* h-6 */
      flex: 1;
      min-width: 0;
      border-radius: 2px;
      opacity: 0.85;
      transition: opacity 0.15s ease;
    }
    .bar:hover { opacity: 1; }
    .bar-ok { background: #10b981; }
    .bar-down { background: #f43f5e; }
    .bars-legend {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 10px;
      color: var(--muted-foreground);
    }
    .legend-line { flex: 1; height: 1px; background: var(--border); }

    /* Incidents */
    .maint-banner {
      display: flex;
      align-items: flex-start;
      gap: 0.625rem;
      border-radius: var(--radius-lg);
      border: 1px solid rgba(245, 158, 11, 0.35);
      background: rgba(245, 158, 11, 0.1);
      padding: 0.75rem 1rem;
      font-size: 0.8125rem;
      color: var(--amber-text);
    }
    .maint-text { min-width: 0; overflow-wrap: break-word; line-height: 1.45; }
    .maint-until { opacity: 0.85; font-size: 0.75rem; margin-left: 0.25rem; }

    .inc-list { overflow: hidden; }
    .inc-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.75rem 1rem;
      font-size: 0.75rem;
      border-top: 1px solid var(--border);
    }
    .inc-row:first-child { border-top: 0; }
    .inc-main { display: flex; align-items: flex-start; gap: 0.5rem; min-width: 0; }
    .inc-dot {
      width: 0.375rem;
      height: 0.375rem;
      border-radius: 9999px;
      background: #f43f5e;
      margin-top: 0.375rem;
      flex-shrink: 0;
    }
    .inc-text { min-width: 0; overflow-wrap: break-word; }
    .inc-svc { font-weight: 500; }
    .inc-sep { margin: 0 0.375rem; color: var(--muted-foreground); }
    .inc-time { font-size: 11px; white-space: nowrap; flex-shrink: 0; }

    footer {
      border-top: 1px solid var(--border);
      padding: 1.25rem 1.5rem;
      text-align: center;
      font-size: 11px;
      color: var(--muted-foreground);
    }

    /* Responsividade Mobile (<= 640px — breakpoint sm do Tailwind) */
    @media (max-width: 639px) {
      .wrap { padding-left: 1rem; padding-right: 1rem; }
      .head-inner {
        flex-direction: column;
        align-items: stretch;
        gap: 0.75rem;
      }
      h1 { font-size: 1rem; }
      .head-actions { justify-content: space-between; width: 100%; }
      main { padding-top: 1.25rem; padding-bottom: 1.25rem; }
      .banner {
        flex-direction: column;
        align-items: stretch;
        padding: 1rem;
      }
      .banner-title { font-size: 0.875rem; }
      .banner-right {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        border-top: 1px solid var(--border);
        padding-top: 0.625rem;
      }
      .kpi-grid { gap: 0.625rem; }
      .kpi-card { padding: 0.625rem 0.875rem; }
      .kpi-value { font-size: 1rem; }
      .notice { font-size: 0.75rem; }
      .svc-card { padding: 1rem; }
      .svc-head {
        flex-direction: column;
        align-items: stretch;
      }
      .svc-metrics {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.375rem;
        width: 100%;
      }
      .metric-cell {
        min-width: 0;
        text-align: left;
      }
      .bars { gap: 2px; }
      .bar { height: 1.25rem; border-radius: 3px; }
      .inc-row {
        flex-direction: column;
        align-items: flex-start;
        gap: 0.25rem;
      }
      .inc-time { padding-left: 0.875rem; }
      footer { padding: 1.25rem 1rem; }
    }

    @media (max-width: 379px) {
      .kpi-grid { grid-template-columns: 1fr; }
      .kpi-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .kpi-value { margin-top: 0; }
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap head-inner">
      <div class="brand">
        <span class="brand-dot ${banner.dotCls}" id="sp-brand-dot" aria-hidden="true"></span>
        <div class="brand-text">
          <h1 id="sp-title">${escapeHtml(data.title)}</h1>
          <p class="sub" id="sp-subtitle">${escapeHtml(data.subtitle)}</p>
        </div>
      </div>
      <div class="head-actions">
        <span class="timer-pill mono" id="sp-timer">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span id="sp-timer-val">60s</span>
        </span>
        <div class="head-actions-right">
          <button class="btn btn-icon" id="sp-theme" type="button" title="Alternar tema claro/escuro" aria-label="Alternar tema">
            <svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
            <svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
          </button>
          <button class="btn" id="sp-refresh" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>
            <span>Atualizar</span>
          </button>
        </div>
      </div>
    </div>
  </header>

  <main class="wrap" id="sp-main">
    <section class="banner ${banner.cls}" id="sp-banner" aria-live="polite">
      <div class="banner-left">
        <div class="banner-icon" id="sp-banner-icon" aria-hidden="true">${banner.iconSvg}</div>
        <div class="banner-text">
          <p class="banner-title" id="sp-banner-label">${escapeHtml(banner.label)}</p>
          <p class="banner-sub" id="sp-banner-sub">${escapeHtml(banner.sublabel)}</p>
        </div>
      </div>
      <div class="banner-right">
        <span class="online-pill mono" id="sp-online-count">${onlineCount}/${data.services.length} online</span>
        <span class="updated-at mono" id="sp-updated">${escapeHtml(formatPtBrDate(data.generatedAt))}</span>
      </div>
    </section>

    <section class="kpi-grid" aria-label="Resumo de disponibilidade">
      <div class="kpi-card">
        <div class="kpi-label">Uptime 24h</div>
        <div class="kpi-value mono" id="sp-kpi-24h">${escapeHtml(stats.avg24h)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">SLA 7 dias</div>
        <div class="kpi-value mono" id="sp-kpi-7d">${escapeHtml(stats.avg7d)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Latência média</div>
        <div class="kpi-value mono" id="sp-kpi-lat">${escapeHtml(stats.avgLatency)}</div>
      </div>
    </section>

    <div id="sp-maint-slot">${maintenanceHtml}</div>
    <div id="sp-notice-slot">${noticeHtml}</div>

    <section class="section">
      <div class="sec-head">
        <h2>Serviços Monitorados</h2>
        <span class="sec-hint">Últimas 30 verificações</span>
      </div>
      <div class="svc-list" id="sp-services">${servicesHtml}</div>
    </section>

    <div id="sp-incidents-slot">${incidentsHtml}</div>
  </main>

  <footer>
    Monitoramento contínuo · Atualização automática a cada 60 segundos
  </footer>

  <script nonce="${nonce}">
    (function () {
      var seconds = 60;
      var timerValEl = document.getElementById('sp-timer-val');
      var refreshBtn = document.getElementById('sp-refresh');
      var themeBtn = document.getElementById('sp-theme');

      // Padrão escuro idêntico ao /status, respeitando preferência salva pelo usuário
      try {
        var savedTheme = localStorage.getItem('status-theme');
        if (savedTheme === 'light') {
          document.documentElement.classList.remove('dark');
        } else {
          document.documentElement.classList.add('dark');
        }
      } catch (e) {}

      if (themeBtn) {
        themeBtn.addEventListener('click', function () {
          var isDark = document.documentElement.classList.toggle('dark');
          try { localStorage.setItem('status-theme', isDark ? 'dark' : 'light'); } catch (e) {}
        });
      }

      function fmtDate(iso) {
        try {
          var d = new Date(iso);
          return new Intl.DateTimeFormat('pt-BR', {
            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
          }).format(d);
        } catch (e) { return iso; }
      }

      function el(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      }

      function makeSvg(cls, shapes) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        if (cls) svg.setAttribute('class', cls);
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        shapes.forEach(function (s) {
          var child = document.createElementNS(ns, s[0]);
          var attrs = s[1];
          for (var k in attrs) child.setAttribute(k, attrs[k]);
          svg.appendChild(child);
        });
        return svg;
      }

      function bannerIconFor(ov) {
        if (ov === 'operational') {
          return makeSvg('', [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'm9 12 2 2 4-4' }]]);
        }
        if (ov === 'degraded') {
          return makeSvg('', [['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }], ['path', { d: 'M12 9v4' }], ['path', { d: 'M12 17h.01' }]]);
        }
        if (ov === 'outage') {
          return makeSvg('', [['rect', { width: '20', height: '8', x: '2', y: '2', rx: '2', ry: '2' }], ['rect', { width: '20', height: '8', x: '2', y: '14', rx: '2', ry: '2' }], ['line', { x1: '6', x2: '6.01', y1: '6', y2: '6' }], ['line', { x1: '6', x2: '6.01', y1: '18', y2: '18' }]]);
        }
        return makeSvg('', [['path', { d: 'M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2' }]]);
      }

      function statusInfo(st) {
        if (st === 'operational') return { text: 'Operacional', cls: 'st-ok', bdot: 'bdot-ok', showDot: true };
        if (st === 'degraded') return { text: 'Lento', cls: 'st-warn', bdot: 'bdot-warn', showDot: true };
        if (st === 'down') return { text: 'Indisponível', cls: 'st-down', bdot: 'bdot-down', showDot: true };
        return { text: 'Aguardando', cls: 'st-unk', bdot: 'bdot-unk', showDot: false };
      }

      function overallInfo(ov) {
        if (ov === 'operational') return {
          text: 'Todos os sistemas operacionais',
          sub: 'Nenhuma anomalia detectada nos serviços monitorados.',
          cls: 'banner-ok', dot: 'dot-ok'
        };
        if (ov === 'degraded') return {
          text: 'Desempenho degradado detectado',
          sub: 'Um ou mais serviços estão respondendo com latência elevada.',
          cls: 'banner-warn', dot: 'dot-warn'
        };
        if (ov === 'outage') return {
          text: 'Interrupção parcial ou total em andamento',
          sub: 'Um ou mais serviços monitorados estão fora do ar no momento.',
          cls: 'banner-down', dot: 'dot-down'
        };
        return {
          text: 'Coletando telemetria dos serviços',
          sub: 'Aguardando as primeiras verificações de disponibilidade.',
          cls: 'banner-unk', dot: 'dot-unk'
        };
      }

      function avgPct(arr) {
        var nums = arr.filter(function (v) { return typeof v === 'number' && isFinite(v); });
        if (!nums.length) return '—';
        var avg = nums.reduce(function (a, b) { return a + b; }, 0) / nums.length;
        return avg.toFixed(2).replace(/\\.00$/, '') + '%';
      }

      function render(data) {
        if (!data || !data.enabled) return;
        document.title = data.title || 'Status';
        var tEl = document.getElementById('sp-title');
        if (tEl) tEl.textContent = data.title || '';
        var sEl = document.getElementById('sp-subtitle');
        if (sEl) sEl.textContent = data.subtitle || '';

        var ov = overallInfo(data.overallStatus);
        var bEl = document.getElementById('sp-banner');
        if (bEl) bEl.className = 'banner ' + ov.cls;
        var biEl = document.getElementById('sp-banner-icon');
        if (biEl) {
          biEl.textContent = '';
          biEl.appendChild(bannerIconFor(data.overallStatus));
        }
        var bdEl = document.getElementById('sp-brand-dot');
        if (bdEl) bdEl.className = 'brand-dot ' + ov.dot;
        var blEl = document.getElementById('sp-banner-label');
        if (blEl) blEl.textContent = ov.text;
        var bsEl = document.getElementById('sp-banner-sub');
        if (bsEl) bsEl.textContent = ov.sub;
        var upEl = document.getElementById('sp-updated');
        if (upEl) upEl.textContent = fmtDate(data.generatedAt);

        var services = Array.isArray(data.services) ? data.services : [];
        var online = services.filter(function (s) { return s.status === 'operational'; }).length;
        var cntEl = document.getElementById('sp-online-count');
        if (cntEl) cntEl.textContent = online + '/' + services.length + ' online';

        var k24 = document.getElementById('sp-kpi-24h');
        if (k24) k24.textContent = avgPct(services.map(function (s) { return s.uptime24hPercent; }));
        var k7 = document.getElementById('sp-kpi-7d');
        if (k7) k7.textContent = avgPct(services.map(function (s) { return s.sla7dPercent; }));
        var lats = services.map(function (s) { return s.latencyMs; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
        var kl = document.getElementById('sp-kpi-lat');
        if (kl) kl.textContent = lats.length ? Math.round(lats.reduce(function (a, b) { return a + b; }, 0) / lats.length) + ' ms' : '—';

        var mSlot = document.getElementById('sp-maint-slot');
        if (mSlot) {
          mSlot.textContent = '';
          if (data.activeMaintenance && data.activeMaintenance.reason) {
            var mb = document.createElement('div');
            mb.className = 'maint-banner';
            var mt = document.createElement('div');
            mt.className = 'maint-text';
            var ms = document.createElement('strong');
            ms.textContent = 'Manutenção programada em andamento';
            mt.appendChild(ms);
            mt.appendChild(document.createTextNode(' — ' + data.activeMaintenance.reason + ' '));
            var mu = document.createElement('span');
            mu.className = 'maint-until mono';
            mu.textContent = '(previsão até ' + fmtDate(data.activeMaintenance.endsAt) + ')';
            mt.appendChild(mu);
            mb.appendChild(mt);
            mSlot.appendChild(mb);
          }
        }

        var nSlot = document.getElementById('sp-notice-slot');
        if (nSlot) {
          nSlot.textContent = '';
          if (data.customMessage) {
            var nBox = el('div', 'notice');
            nBox.appendChild(makeSvg('notice-icon', [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]]));
            nBox.appendChild(el('span', 'notice-text', data.customMessage));
            nSlot.appendChild(nBox);
          }
        }

        var listEl = document.getElementById('sp-services');
        if (listEl) {
          listEl.textContent = '';
          if (services.length === 0) {
            listEl.appendChild(el('div', 'card empty', 'Nenhum serviço marcado como público até o momento.'));
          } else {
            services.forEach(function (svc) {
              var card = el('article', 'card svc-card');
              var head = el('div', 'svc-head');
              var meta = el('div', 'svc-meta');
              var row = el('div', 'svc-title-row');
              var st = statusInfo(svc.status);
              row.appendChild(el('span', 'svc-dot ' + st.cls));
              row.appendChild(el('span', 'svc-name', svc.name));
              var badge = el('span', 'badge ' + st.cls);
              if (st.showDot) badge.appendChild(el('span', 'badge-dot ' + st.bdot));
              badge.appendChild(document.createTextNode(st.text));
              row.appendChild(badge);
              meta.appendChild(row);
              if (svc.displayHost) {
                meta.appendChild(el('p', 'svc-host mono', svc.displayHost));
              }
              head.appendChild(meta);

              var metrics = el('div', 'svc-metrics');
              var m1 = el('div', 'metric-cell');
              m1.appendChild(el('div', 'metric-k', 'Latência'));
              m1.appendChild(el('div', 'metric-v mono', svc.latencyMs != null ? svc.latencyMs + ' ms' : '—'));
              var m2 = el('div', 'metric-cell');
              m2.appendChild(el('div', 'metric-k', '24h'));
              m2.appendChild(el('div', 'metric-v mono', svc.uptime24hPercent != null ? svc.uptime24hPercent + '%' : '—'));
              var m3 = el('div', 'metric-cell');
              m3.appendChild(el('div', 'metric-k', 'SLA 7d'));
              m3.appendChild(el('div', 'metric-v mono', svc.sla7dPercent != null ? svc.sla7dPercent + '%' : '—'));
              metrics.appendChild(m1);
              metrics.appendChild(m2);
              metrics.appendChild(m3);
              head.appendChild(metrics);
              card.appendChild(head);

              if (Array.isArray(svc.bars) && svc.bars.length > 0) {
                var block = el('div', 'bars-block');
                var barsWrap = el('div', 'bars');
                svc.bars.forEach(function (bar) {
                  var b = el('div', 'bar ' + (bar.ok ? 'bar-ok' : 'bar-down'));
                  b.title = fmtDate(bar.ts) + ' · ' + (bar.ok ? 'Operacional' : 'Falha') + ' · ' + bar.latencyMs + 'ms';
                  barsWrap.appendChild(b);
                });
                block.appendChild(barsWrap);
                var leg = el('div', 'bars-legend');
                leg.appendChild(el('span', 'mono', svc.bars[0] ? fmtDate(svc.bars[0].ts) : 'Início'));
                leg.appendChild(el('span', 'legend-line'));
                leg.appendChild(el('span', '', 'Agora'));
                block.appendChild(leg);
                card.appendChild(block);
              }
              listEl.appendChild(card);
            });
          }
        }

        var incSlot = document.getElementById('sp-incidents-slot');
        if (incSlot) {
          incSlot.textContent = '';
          var incs = Array.isArray(data.incidents) ? data.incidents : [];
          if (incs.length > 0) {
            var sec = el('section', 'section');
            var sh = el('div', 'sec-head');
            sh.appendChild(el('h2', '', 'Eventos Recentes'));
            sh.appendChild(el('span', 'sec-hint', 'Últimas 24 horas'));
            sec.appendChild(sh);
            var incCard = el('div', 'card inc-list');
            incs.forEach(function (inc) {
              var row = el('div', 'inc-row');
              var main = el('div', 'inc-main');
              main.appendChild(el('span', 'inc-dot'));
              var txt = el('div', 'inc-text');
              txt.appendChild(el('span', 'inc-svc', inc.serviceName));
              txt.appendChild(el('span', 'inc-sep', '·'));
              txt.appendChild(el('span', 'muted', inc.summary));
              main.appendChild(txt);
              row.appendChild(main);
              row.appendChild(el('span', 'inc-time mono muted', fmtDate(inc.ts)));
              incCard.appendChild(row);
            });
            sec.appendChild(incCard);
            incSlot.appendChild(sec);
          }
        }
      }

      function refresh() {
        if (refreshBtn) {
          refreshBtn.disabled = true;
          refreshBtn.classList.add('spinning');
        }
        fetch('/api/public/status', { headers: { Accept: 'application/json' }, cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (json) { if (json) render(json); })
          .catch(function () {})
          .finally(function () {
            seconds = 60;
            if (timerValEl) timerValEl.textContent = '60s';
            if (refreshBtn) {
              refreshBtn.disabled = false;
              refreshBtn.classList.remove('spinning');
            }
          });
      }

      if (refreshBtn) refreshBtn.addEventListener('click', refresh);
      setInterval(function () {
        seconds -= 1;
        if (seconds <= 0) {
          refresh();
        } else if (timerValEl) {
          timerValEl.textContent = seconds + 's';
        }
      }, 1000);
    })();
  </script>
</body>
</html>`;

  return { html, nonce, csp };
}
