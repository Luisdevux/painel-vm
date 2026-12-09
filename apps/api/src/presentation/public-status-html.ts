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

function statusLabel(status: PublicStatusService['status']): { text: string; cls: string } {
  switch (status) {
    case 'operational':
      return { text: 'Operacional', cls: 'st-ok' };
    case 'degraded':
      return { text: 'Lento', cls: 'st-warn' };
    case 'down':
      return { text: 'Indisponível', cls: 'st-down' };
    default:
      return { text: 'Aguardando', cls: 'st-unk' };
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
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>',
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
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>',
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
 * Renderiza uma Status Page HTML5 completamente independente, responsiva e autocontida
 * para o subdomínio público dedicado (ex.: status.seudominio.com).
 *
 * Segurança (Defense-in-Depth):
 * - ZERO bundles/rotas/strings do painel administrativo
 * - ZERO dependências externas ou CDNs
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
    `style-src 'nonce-${nonce}'`,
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
      ? `<div class="card empty">Nenhum serviço público configurado até o momento.</div>`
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
                    <span class="badge ${st.cls}">${escapeHtml(st.text)}</span>
                  </div>
                  ${
                    svc.displayHost
                      ? `<div class="svc-host">${escapeHtml(svc.displayHost)}</div>`
                      : ''
                  }
                </div>
                <div class="svc-metrics">
                  <div class="metric-cell">
                    <span class="metric-k">Latência</span>
                    <span class="metric-v mono">${svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-k">24h</span>
                    <span class="metric-v mono">${svc.uptime24hPercent != null ? `${svc.uptime24hPercent}%` : '—'}</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-k">SLA 7d</span>
                    <span class="metric-v mono">${svc.sla7dPercent != null ? `${svc.sla7dPercent}%` : '—'}</span>
                  </div>
                </div>
              </div>
              ${
                barsHtml
                  ? `<div class="bars-block">
                      <div class="bars" role="img" aria-label="Histórico recente de ${escapeHtml(svc.name)}">${barsHtml}</div>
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
                      <strong>${escapeHtml(inc.serviceName)}</strong>
                      <span class="muted"> · ${escapeHtml(inc.summary)}</span>
                    </div>
                  </div>
                  <div class="inc-time mono muted">${escapeHtml(formatPtBrDate(inc.ts))}</div>
                </div>`,
              )
              .join('\n')}
          </div>
        </section>`;

  const noticeHtml = data.customMessage
    ? `<div class="notice">
        <span class="notice-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        </span>
        <div class="notice-text">${escapeHtml(data.customMessage)}</div>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <title>${escapeHtml(data.title)}</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light dark;
      --bg: #f6f7f9;
      --fg: #0f172a;
      --muted: #64748b;
      --card: #ffffff;
      --surface-2: #f1f5f9;
      --border: #e2e8f0;
      --border-strong: #cbd5e1;
      --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03);
      --ok: #10b981;
      --ok-fg: #047857;
      --ok-bg: rgba(16, 185, 129, 0.1);
      --ok-bd: rgba(16, 185, 129, 0.28);
      --warn: #f59e0b;
      --warn-fg: #b45309;
      --warn-bg: rgba(245, 158, 11, 0.11);
      --warn-bd: rgba(245, 158, 11, 0.3);
      --down: #f43f5e;
      --down-fg: #be123c;
      --down-bg: rgba(244, 63, 94, 0.1);
      --down-bd: rgba(244, 63, 94, 0.3);
      --info-bg: rgba(14, 165, 233, 0.08);
      --info-bd: rgba(14, 165, 233, 0.28);
      --info-fg: #0369a1;
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --bg: #090a0d;
        --fg: #f4f4f5;
        --muted: #a1a1aa;
        --card: #111318;
        --surface-2: #181b22;
        --border: #232732;
        --border-strong: #323746;
        --shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
        --ok-fg: #34d399;
        --ok-bg: rgba(16, 185, 129, 0.11);
        --ok-bd: rgba(16, 185, 129, 0.28);
        --warn-fg: #fbbf24;
        --warn-bg: rgba(245, 158, 11, 0.12);
        --warn-bd: rgba(245, 158, 11, 0.3);
        --down-fg: #fb7185;
        --down-bg: rgba(244, 63, 94, 0.12);
        --down-bd: rgba(244, 63, 94, 0.32);
        --info-bg: rgba(14, 165, 233, 0.1);
        --info-bd: rgba(56, 189, 248, 0.28);
        --info-fg: #bae6fd;
      }
    }
    :root[data-theme="dark"] {
      --bg: #090a0d;
      --fg: #f4f4f5;
      --muted: #a1a1aa;
      --card: #111318;
      --surface-2: #181b22;
      --border: #232732;
      --border-strong: #323746;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
      --ok-fg: #34d399;
      --ok-bg: rgba(16, 185, 129, 0.11);
      --ok-bd: rgba(16, 185, 129, 0.28);
      --warn-fg: #fbbf24;
      --warn-bg: rgba(245, 158, 11, 0.12);
      --warn-bd: rgba(245, 158, 11, 0.3);
      --down-fg: #fb7185;
      --down-bg: rgba(244, 63, 94, 0.12);
      --down-bd: rgba(244, 63, 94, 0.32);
      --info-bg: rgba(14, 165, 233, 0.1);
      --info-bd: rgba(56, 189, 248, 0.28);
      --info-fg: #bae6fd;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body { max-width: 100%; overflow-x: hidden; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .muted { color: var(--muted); }
    .wrap {
      width: 100%;
      max-width: 900px;
      margin: 0 auto;
      padding: 0 20px;
    }

    /* Header */
    header {
      border-bottom: 1px solid var(--border);
      background: var(--card);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .head-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-top: 16px;
      padding-bottom: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      flex: 1;
    }
    .brand-dot {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      flex-shrink: 0;
      position: relative;
    }
    .dot-ok { background: var(--ok); box-shadow: 0 0 0 4px var(--ok-bg); }
    .dot-warn { background: var(--warn); box-shadow: 0 0 0 4px var(--warn-bg); }
    .dot-down { background: var(--down); box-shadow: 0 0 0 4px var(--down-bg); }
    .dot-unk { background: var(--muted); box-shadow: 0 0 0 4px var(--surface-2); }
    .brand-text { min-width: 0; }
    h1 {
      margin: 0;
      font-size: 1.125rem;
      font-weight: 650;
      letter-spacing: -0.02em;
      overflow-wrap: anywhere;
    }
    .sub {
      margin: 1px 0 0;
      font-size: 0.8rem;
      color: var(--muted);
      overflow-wrap: anywhere;
    }
    .head-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .head-actions-right {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .timer-pill {
      display: inline-flex;
      align-items: center;
      padding: 4px 9px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      font-size: 0.72rem;
      color: var(--muted);
      white-space: nowrap;
    }
    .btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--fg);
      border-radius: 8px;
      height: 32px;
      padding: 0 11px;
      font-size: 0.78rem;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .btn:hover { background: var(--surface-2); border-color: var(--border-strong); }
    .btn:disabled { opacity: 0.6; cursor: wait; }
    .btn-icon { width: 32px; padding: 0; }
    .btn svg { width: 14px; height: 14px; flex-shrink: 0; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .spinning svg { animation: spin 0.8s linear infinite; }

    /* Main */
    main {
      flex: 1;
      padding-top: 24px;
      padding-bottom: 40px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    /* Hero Banner */
    .banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px 20px;
      background: var(--card);
      box-shadow: var(--shadow);
    }
    .banner-ok { border-color: var(--ok-bd); background: linear-gradient(180deg, var(--ok-bg), var(--card) 95%); }
    .banner-warn { border-color: var(--warn-bd); background: linear-gradient(180deg, var(--warn-bg), var(--card) 95%); }
    .banner-down { border-color: var(--down-bd); background: linear-gradient(180deg, var(--down-bg), var(--card) 95%); }
    .banner-left {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }
    .banner-icon {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      border: 1px solid var(--border);
      background: var(--card);
    }
    .banner-ok .banner-icon { color: var(--ok-fg); border-color: var(--ok-bd); }
    .banner-warn .banner-icon { color: var(--warn-fg); border-color: var(--warn-bd); }
    .banner-down .banner-icon { color: var(--down-fg); border-color: var(--down-bd); }
    .banner-unk .banner-icon { color: var(--muted); }
    .banner-icon svg { width: 20px; height: 20px; }
    .banner-title { font-size: 1rem; font-weight: 650; margin: 0; letter-spacing: -0.01em; }
    .banner-sub { font-size: 0.78rem; color: var(--muted); margin: 2px 0 0; }
    .banner-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
      flex-shrink: 0;
    }
    .online-pill {
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--border);
      background: var(--card);
      border-radius: 999px;
      padding: 4px 11px;
      font-size: 0.76rem;
      font-weight: 600;
    }
    .updated-at { font-size: 0.7rem; color: var(--muted); }

    /* KPI Summary Strip */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .kpi-card {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--card);
      padding: 13px 16px;
      box-shadow: var(--shadow);
    }
    .kpi-label {
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      font-weight: 600;
    }
    .kpi-value {
      margin-top: 4px;
      font-size: 1.2rem;
      font-weight: 650;
      letter-spacing: -0.02em;
    }

    /* Notice */
    .notice {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      border: 1px solid var(--info-bd);
      background: var(--info-bg);
      color: var(--info-fg);
      border-radius: 12px;
      padding: 12px 15px;
      font-size: 0.84rem;
    }
    .notice-icon { flex-shrink: 0; margin-top: 2px; }
    .notice-icon svg { width: 16px; height: 16px; display: block; }
    .notice-text { min-width: 0; overflow-wrap: anywhere; }

    /* Sections & Cards */
    .section { display: flex; flex-direction: column; gap: 10px; }
    .sec-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }
    .sec-head h2 { margin: 0; font-size: 0.92rem; font-weight: 650; letter-spacing: -0.01em; }
    .sec-hint { font-size: 0.72rem; color: var(--muted); }
    .card {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--card);
      box-shadow: var(--shadow);
    }
    .empty { padding: 32px 16px; text-align: center; font-size: 0.85rem; color: var(--muted); }

    /* Service Cards */
    .svc-list { display: flex; flex-direction: column; gap: 12px; }
    .svc-card {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      transition: border-color 0.15s ease;
    }
    .svc-card:hover { border-color: var(--border-strong); }
    .svc-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }
    .svc-meta { min-width: 0; flex: 1; }
    .svc-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .svc-dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .svc-dot.st-ok { background: var(--ok); }
    .svc-dot.st-warn { background: var(--warn); }
    .svc-dot.st-down { background: var(--down); }
    .svc-dot.st-unk { background: var(--muted); }
    .svc-name { font-weight: 620; font-size: 0.95rem; overflow-wrap: anywhere; }
    .svc-host {
      margin-top: 2px;
      padding-left: 16px;
      font-size: 0.74rem;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      word-break: break-all;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 0.7rem;
      font-weight: 600;
      border: 1px solid transparent;
    }
    .badge.st-ok { background: var(--ok-bg); color: var(--ok-fg); border-color: var(--ok-bd); }
    .badge.st-warn { background: var(--warn-bg); color: var(--warn-fg); border-color: var(--warn-bd); }
    .badge.st-down { background: var(--down-bg); color: var(--down-fg); border-color: var(--down-bd); }
    .badge.st-unk { background: var(--surface-2); color: var(--muted); border-color: var(--border); }

    .svc-metrics {
      display: grid;
      grid-template-columns: repeat(3, auto);
      gap: 8px;
      flex-shrink: 0;
    }
    .metric-cell {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      padding: 4px 10px;
      border-radius: 8px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      min-width: 72px;
    }
    .metric-k { font-size: 0.64rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
    .metric-v { font-size: 0.78rem; font-weight: 600; }

    /* Uptime Bars */
    .bars-block { display: flex; flex-direction: column; gap: 6px; }
    .bars { display: flex; align-items: center; gap: 3px; width: 100%; }
    .bar {
      height: 26px;
      flex: 1;
      min-width: 0;
      border-radius: 4px;
      opacity: 0.88;
      transition: opacity 0.12s ease, transform 0.12s ease;
    }
    .bar:hover { opacity: 1; transform: scaleY(1.08); }
    .bar-ok { background: var(--ok); }
    .bar-down { background: var(--down); }
    .bars-legend {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.68rem;
      color: var(--muted);
    }
    .legend-line { flex: 1; height: 1px; background: var(--border); }

    /* Incidents */
    .inc-list { overflow: hidden; }
    .inc-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      font-size: 0.82rem;
      border-top: 1px solid var(--border);
    }
    .inc-row:first-child { border-top: 0; }
    .inc-main { display: flex; align-items: flex-start; gap: 9px; min-width: 0; flex: 1; }
    .inc-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--down);
      margin-top: 7px;
      flex-shrink: 0;
    }
    .inc-text { min-width: 0; overflow-wrap: anywhere; }
    .inc-time { font-size: 0.73rem; white-space: nowrap; flex-shrink: 0; }

    footer {
      border-top: 1px solid var(--border);
      padding: 18px 0 28px;
      font-size: 0.73rem;
      color: var(--muted);
      text-align: center;
    }

    /* Responsividade Tablet & Mobile */
    @media (max-width: 680px) {
      .wrap { padding: 0 14px; }
      .head-inner {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
        padding-top: 13px;
        padding-bottom: 13px;
      }
      .head-actions {
        justify-content: space-between;
        width: 100%;
      }
      .head-actions-right { display: flex; align-items: center; gap: 6px; }
      main { padding-top: 16px; padding-bottom: 32px; gap: 16px; }
      .banner {
        flex-direction: column;
        align-items: stretch;
        gap: 12px;
        padding: 15px;
      }
      .banner-right {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        padding-top: 10px;
        border-top: 1px solid var(--border);
      }
      .kpi-grid {
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      .kpi-card { padding: 10px 11px; }
      .kpi-label { font-size: 0.62rem; }
      .kpi-value { font-size: 1rem; }
      .svc-card { padding: 14px; gap: 12px; }
      .svc-head {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
      }
      .svc-metrics {
        grid-template-columns: repeat(3, minmax(0, 1fr));
        width: 100%;
        gap: 6px;
      }
      .metric-cell {
        align-items: flex-start;
        min-width: 0;
        padding: 6px 8px;
      }
      .bars { gap: 2px; }
      .bar { height: 22px; border-radius: 3px; }
      .inc-row {
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
        padding: 11px 14px;
      }
      .inc-time { padding-left: 16px; }
    }

    @media (max-width: 380px) {
      .kpi-grid { grid-template-columns: 1fr; }
      .kpi-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .kpi-value { margin-top: 0; font-size: 0.95rem; }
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
        <span class="timer-pill mono" id="sp-timer">Atualiza em 60s</span>
        <div class="head-actions-right">
          <button class="btn btn-icon" id="sp-theme" type="button" title="Alternar tema claro/escuro" aria-label="Alternar tema">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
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
        <div>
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
    <div class="wrap">Monitoramento contínuo · Atualização automática a cada 60 segundos</div>
  </footer>

  <script nonce="${nonce}">
    (function () {
      var seconds = 60;
      var timerEl = document.getElementById('sp-timer');
      var refreshBtn = document.getElementById('sp-refresh');
      var themeBtn = document.getElementById('sp-theme');

      try {
        var savedTheme = localStorage.getItem('status-theme');
        if (savedTheme === 'dark' || savedTheme === 'light') {
          document.documentElement.setAttribute('data-theme', savedTheme);
        }
      } catch (e) {}

      if (themeBtn) {
        themeBtn.addEventListener('click', function () {
          var current = document.documentElement.getAttribute('data-theme');
          var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
          var isDark = current ? current === 'dark' : prefersDark;
          var next = isDark ? 'light' : 'dark';
          document.documentElement.setAttribute('data-theme', next);
          try { localStorage.setItem('status-theme', next); } catch (e) {}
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

      function statusInfo(st) {
        if (st === 'operational') return { text: 'Operacional', cls: 'st-ok' };
        if (st === 'degraded') return { text: 'Lento', cls: 'st-warn' };
        if (st === 'down') return { text: 'Indisponível', cls: 'st-down' };
        return { text: 'Aguardando', cls: 'st-unk' };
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

        var nSlot = document.getElementById('sp-notice-slot');
        if (nSlot) {
          nSlot.textContent = '';
          if (data.customMessage) {
            var nBox = el('div', 'notice');
            nBox.appendChild(el('div', 'notice-text', data.customMessage));
            nSlot.appendChild(nBox);
          }
        }

        var listEl = document.getElementById('sp-services');
        if (listEl) {
          listEl.textContent = '';
          if (services.length === 0) {
            listEl.appendChild(el('div', 'card empty', 'Nenhum serviço público configurado até o momento.'));
          } else {
            services.forEach(function (svc) {
              var card = el('article', 'card svc-card');
              var head = el('div', 'svc-head');
              var meta = el('div', 'svc-meta');
              var row = el('div', 'svc-title-row');
              var st = statusInfo(svc.status);
              row.appendChild(el('span', 'svc-dot ' + st.cls));
              row.appendChild(el('span', 'svc-name', svc.name));
              row.appendChild(el('span', 'badge ' + st.cls, st.text));
              meta.appendChild(row);
              if (svc.displayHost) {
                meta.appendChild(el('div', 'svc-host', svc.displayHost));
              }
              head.appendChild(meta);

              var metrics = el('div', 'svc-metrics');
              var m1 = el('div', 'metric-cell');
              m1.appendChild(el('span', 'metric-k', 'Latência'));
              m1.appendChild(el('span', 'metric-v mono', svc.latencyMs != null ? svc.latencyMs + ' ms' : '—'));
              var m2 = el('div', 'metric-cell');
              m2.appendChild(el('span', 'metric-k', '24h'));
              m2.appendChild(el('span', 'metric-v mono', svc.uptime24hPercent != null ? svc.uptime24hPercent + '%' : '—'));
              var m3 = el('div', 'metric-cell');
              m3.appendChild(el('span', 'metric-k', 'SLA 7d'));
              m3.appendChild(el('span', 'metric-v mono', svc.sla7dPercent != null ? svc.sla7dPercent + '%' : '—'));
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
              txt.appendChild(el('strong', '', inc.serviceName));
              txt.appendChild(el('span', 'muted', ' · ' + inc.summary));
              main.appendChild(txt);
              row.appendChild(main);
              row.appendChild(el('div', 'inc-time mono muted', fmtDate(inc.ts)));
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
        } else if (timerEl) {
          timerEl.textContent = 'Atualiza em ' + seconds + 's';
        }
      }, 1000);
    })();
  </script>
</body>
</html>`;

  return { html, nonce, csp };
}
