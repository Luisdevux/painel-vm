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
  cls: string;
} {
  switch (overall) {
    case 'operational':
      return { label: 'Todos os serviços operacionais', cls: 'banner-ok' };
    case 'degraded':
      return { label: 'Desempenho degradado detectado', cls: 'banner-warn' };
    case 'outage':
      return { label: 'Interrupção parcial ou total em andamento', cls: 'banner-down' };
    default:
      return { label: 'Coletando telemetria dos serviços', cls: 'banner-unk' };
  }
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
 * Renderiza uma Status Page HTML5 completamente independente e autocontida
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

            return `<article class="card svc-card">
              <div class="svc-head">
                <div class="svc-meta">
                  <div class="svc-title-row">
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
                  <span class="pill">${svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}</span>
                  <span class="pill">24h: ${svc.uptime24hPercent != null ? `${svc.uptime24hPercent}%` : '—'}</span>
                  <span class="pill">7d: ${svc.sla7dPercent != null ? `${svc.sla7dPercent}%` : '—'}</span>
                </div>
              </div>
              ${barsHtml ? `<div class="bars">${barsHtml}</div>` : ''}
            </article>`;
          })
          .join('\n');

  const incidentsHtml =
    data.incidents.length === 0
      ? ''
      : `<section class="section">
          <div class="sec-head"><h2>Eventos Recentes (últimas 24h)</h2></div>
          <div class="card inc-list">
            ${data.incidents
              .map(
                (inc) => `<div class="inc-row">
                  <div><strong>${escapeHtml(inc.serviceName)}</strong> <span class="muted">· ${escapeHtml(inc.summary)}</span></div>
                  <div class="mono muted">${escapeHtml(formatPtBrDate(inc.ts))}</div>
                </div>`,
              )
              .join('\n')}
          </div>
        </section>`;

  const noticeHtml = data.customMessage
    ? `<div class="notice">${escapeHtml(data.customMessage)}</div>`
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
      --bg: #fafafa;
      --fg: #09090b;
      --muted: #71717a;
      --card: #ffffff;
      --border: #e4e4e7;
      --pill: #f4f4f5;
      --ok: #10b981;
      --warn: #f59e0b;
      --down: #f43f5e;
      --info-bg: rgba(14, 165, 233, 0.08);
      --info-bd: rgba(14, 165, 233, 0.3);
      --info-fg: #0369a1;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #09090b;
        --fg: #fafafa;
        --muted: #a1a1aa;
        --card: #111113;
        --border: #27272a;
        --pill: #18181b;
        --info-bg: rgba(14, 165, 233, 0.1);
        --info-bd: rgba(56, 189, 248, 0.3);
        --info-fg: #bae6fd;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .muted { color: var(--muted); }
    header {
      border-bottom: 1px solid var(--border);
      background: var(--card);
    }
    .wrap {
      max-width: 880px;
      margin: 0 auto;
      padding: 0 20px;
    }
    .head-inner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 20px 0;
    }
    h1 {
      margin: 0;
      font-size: 1.2rem;
      font-weight: 600;
      letter-spacing: -0.015em;
    }
    .sub {
      margin: 2px 0 0;
      font-size: 0.82rem;
      color: var(--muted);
    }
    .head-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 0.75rem;
    }
    .btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--fg);
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 0.78rem;
      font-weight: 500;
      cursor: pointer;
    }
    .btn:hover { background: var(--pill); }
    main {
      padding: 24px 0 40px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .banner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
      background: var(--card);
    }
    .banner-ok { border-color: rgba(16, 185, 129, 0.35); background: rgba(16, 185, 129, 0.08); }
    .banner-warn { border-color: rgba(245, 158, 11, 0.35); background: rgba(245, 158, 11, 0.08); }
    .banner-down { border-color: rgba(244, 63, 94, 0.4); background: rgba(244, 63, 94, 0.09); }
    .banner-title { font-size: 0.98rem; font-weight: 600; margin: 0; }
    .banner-sub { font-size: 0.72rem; color: var(--muted); margin: 2px 0 0; }
    .notice {
      border: 1px solid var(--info-bd);
      background: var(--info-bg);
      color: var(--info-fg);
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 0.84rem;
    }
    .section { display: flex; flex-direction: column; gap: 10px; }
    .sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .sec-head h2 { margin: 0; font-size: 0.9rem; font-weight: 600; }
    .card {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--card);
    }
    .empty { padding: 28px 16px; text-align: center; font-size: 0.85rem; color: var(--muted); }
    .svc-list { display: flex; flex-direction: column; gap: 12px; }
    .svc-card { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .svc-head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .svc-meta { min-width: 0; }
    .svc-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .svc-name { font-weight: 600; font-size: 0.95rem; }
    .svc-host {
      margin-top: 2px;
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
    }
    .st-ok { background: rgba(16, 185, 129, 0.16); color: #10b981; }
    .st-warn { background: rgba(245, 158, 11, 0.16); color: #f59e0b; }
    .st-down { background: rgba(244, 63, 94, 0.18); color: #f43f5e; }
    .st-unk { background: var(--pill); color: var(--muted); }
    .svc-metrics {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.73rem;
    }
    .pill {
      border: 1px solid var(--border);
      background: var(--pill);
      border-radius: 6px;
      padding: 2px 8px;
      font-variant-numeric: tabular-nums;
    }
    .bars { display: flex; align-items: center; gap: 3px; }
    .bar { height: 20px; flex: 1; border-radius: 3px; opacity: 0.88; }
    .bar-ok { background: var(--ok); }
    .bar-down { background: var(--down); }
    .inc-list { overflow: hidden; }
    .inc-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 11px 16px;
      font-size: 0.8rem;
      border-top: 1px solid var(--border);
    }
    .inc-row:first-child { border-top: 0; }
    footer {
      text-align: center;
      font-size: 0.72rem;
      color: var(--muted);
      padding-bottom: 32px;
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap head-inner">
      <div>
        <h1 id="sp-title">${escapeHtml(data.title)}</h1>
        <p class="sub" id="sp-subtitle">${escapeHtml(data.subtitle)}</p>
      </div>
      <div class="head-actions">
        <span class="mono muted" id="sp-timer">Atualiza em 60s</span>
        <button class="btn" id="sp-refresh" type="button">Atualizar</button>
      </div>
    </div>
  </header>

  <main class="wrap" id="sp-main">
    <div class="banner ${banner.cls}" id="sp-banner">
      <div>
        <p class="banner-title" id="sp-banner-label">${escapeHtml(banner.label)}</p>
        <p class="banner-sub mono" id="sp-updated">Última verificação: ${escapeHtml(formatPtBrDate(data.generatedAt))}</p>
      </div>
      <span class="pill mono" id="sp-online-count">${onlineCount}/${data.services.length} online</span>
    </div>

    <div id="sp-notice-slot">${noticeHtml}</div>

    <section class="section">
      <div class="sec-head">
        <h2>Serviços Monitorados</h2>
        <span class="muted" style="font-size:0.72rem">Barras: últimas 30 verificações</span>
      </div>
      <div class="svc-list" id="sp-services">${servicesHtml}</div>
    </section>

    <div id="sp-incidents-slot">${incidentsHtml}</div>
  </main>

  <footer class="wrap">Monitoramento automatizado · Atualização automática a cada 60s</footer>

  <script nonce="${nonce}">
    (function () {
      var seconds = 60;
      var timerEl = document.getElementById('sp-timer');
      var refreshBtn = document.getElementById('sp-refresh');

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
        if (ov === 'operational') return { text: 'Todos os serviços operacionais', cls: 'banner-ok' };
        if (ov === 'degraded') return { text: 'Desempenho degradado detectado', cls: 'banner-warn' };
        if (ov === 'outage') return { text: 'Interrupção parcial ou total em andamento', cls: 'banner-down' };
        return { text: 'Coletando telemetria dos serviços', cls: 'banner-unk' };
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
        var blEl = document.getElementById('sp-banner-label');
        if (blEl) blEl.textContent = ov.text;
        var upEl = document.getElementById('sp-updated');
        if (upEl) upEl.textContent = 'Última verificação: ' + fmtDate(data.generatedAt);

        var services = Array.isArray(data.services) ? data.services : [];
        var online = services.filter(function (s) { return s.status === 'operational'; }).length;
        var cntEl = document.getElementById('sp-online-count');
        if (cntEl) cntEl.textContent = online + '/' + services.length + ' online';

        var nSlot = document.getElementById('sp-notice-slot');
        if (nSlot) {
          nSlot.textContent = '';
          if (data.customMessage) nSlot.appendChild(el('div', 'notice', data.customMessage));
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
              row.appendChild(el('span', 'svc-name', svc.name));
              var st = statusInfo(svc.status);
              row.appendChild(el('span', 'badge ' + st.cls, st.text));
              meta.appendChild(row);
              if (svc.displayHost) {
                meta.appendChild(el('div', 'svc-host', svc.displayHost));
              }
              head.appendChild(meta);

              var metrics = el('div', 'svc-metrics');
              metrics.appendChild(el('span', 'pill', svc.latencyMs != null ? svc.latencyMs + ' ms' : '—'));
              metrics.appendChild(el('span', 'pill', '24h: ' + (svc.uptime24hPercent != null ? svc.uptime24hPercent + '%' : '—')));
              metrics.appendChild(el('span', 'pill', '7d: ' + (svc.sla7dPercent != null ? svc.sla7dPercent + '%' : '—')));
              head.appendChild(metrics);
              card.appendChild(head);

              if (Array.isArray(svc.bars) && svc.bars.length > 0) {
                var barsWrap = el('div', 'bars');
                svc.bars.forEach(function (bar) {
                  var b = el('div', 'bar ' + (bar.ok ? 'bar-ok' : 'bar-down'));
                  b.title = fmtDate(bar.ts) + ' · ' + (bar.ok ? 'Operacional' : 'Falha') + ' · ' + bar.latencyMs + 'ms';
                  barsWrap.appendChild(b);
                });
                card.appendChild(barsWrap);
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
            sh.appendChild(el('h2', '', 'Eventos Recentes (últimas 24h)'));
            sec.appendChild(sh);
            var incCard = el('div', 'card inc-list');
            incs.forEach(function (inc) {
              var row = el('div', 'inc-row');
              var left = el('div');
              left.appendChild(el('strong', '', inc.serviceName));
              left.appendChild(el('span', 'muted', ' · ' + inc.summary));
              row.appendChild(left);
              row.appendChild(el('div', 'mono muted', fmtDate(inc.ts)));
              incCard.appendChild(row);
            });
            sec.appendChild(incCard);
            incSlot.appendChild(sec);
          }
        }
      }

      function refresh() {
        if (refreshBtn) refreshBtn.disabled = true;
        fetch('/api/public/status', { headers: { Accept: 'application/json' }, cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (json) { if (json) render(json); })
          .catch(function () {})
          .finally(function () {
            seconds = 60;
            if (refreshBtn) refreshBtn.disabled = false;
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
