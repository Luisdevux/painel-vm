#!/usr/bin/env bash
set -euo pipefail

run_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo "$@"
  fi
}

# Resolve dinamicamente o diretório raiz do repositório (funciona em qualquer usuário/caminho)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RUN_USER="${SUDO_USER:-$(id -un)}"
RUN_GROUP="$(id -gn "$RUN_USER")"
USER_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6 || echo "${HOME:-/root}")"

cd "$APP_DIR"

if [ ! -f ".env" ]; then
  echo "❌ Arquivo .env não encontrado em $APP_DIR/.env"
  echo "   Copie .env.example para .env, preencha os valores e aplique chmod 600 .env."
  exit 1
fi

# Lê PANEL_SERVICE_NAME do .env (ignorando comentários inline) sem executar código arbitrário
RAW_SERVICE_NAME="$(grep -E '^[[:space:]]*PANEL_SERVICE_NAME=' .env | tail -n 1 | cut -d'=' -f2- | sed 's/#.*//' | tr -d "\"'[:space:]" || true)"
SERVICE_NAME="${RAW_SERVICE_NAME:-vmcontrol.service}"
case "$SERVICE_NAME" in
  *.service) ;;
  *) SERVICE_NAME="${SERVICE_NAME}.service" ;;
esac

if ! [[ "$SERVICE_NAME" =~ ^[a-zA-Z0-9@_.-]{1,128}$ ]] || [[ "$SERVICE_NAME" == *".."* ]]; then
  echo "❌ PANEL_SERVICE_NAME inválido no .env: $SERVICE_NAME"
  exit 1
fi

echo "➡️ [vmcontrol] Atualizando e compilando em $APP_DIR (serviço: $SERVICE_NAME)..."

# Garante permissão restrita no .env
chmod 600 .env

# Carrega nvm se disponível (desativa nounset temporariamente pois nvm.sh usa variáveis não inicializadas)
export NVM_DIR="${USER_HOME}/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  set +u
  # shellcheck disable=SC1090
  . "$NVM_DIR/nvm.sh"
  set -u
fi

echo "➡️ [git] Baixando última versão da branch atual..."
git pull --ff-only

echo "➡️ [npm] Instalando dependências..."
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund --no-save
fi

echo "➡️ [build] Compilando shared, api e web..."
npm run build

# Se executado via sudo, devolve posse para RUN_USER para não quebrar self-updates futuros pela UI
if [ "$(id -u)" -eq 0 ] && [ "$RUN_USER" != "root" ]; then
  chown -R "${RUN_USER}:${RUN_GROUP}" "$APP_DIR"
fi

UNIT_PATH="/etc/systemd/system/$SERVICE_NAME"
if [ ! -f "$UNIT_PATH" ] || [ "${1:-}" = "--reinstall-service" ]; then
  NODE_BIN="$(command -v node)"
  SYSLOG_ID="${SERVICE_NAME%.service}"

  echo "➡️ [systemd] Gerando unit dinâmica em $UNIT_PATH (user: $RUN_USER)..."
  run_root tee "$UNIT_PATH" >/dev/null <<EOF
[Unit]
Description=VM Control v2 — Console Administrativo da VM (Fastify + React)
Documentation=https://github.com/Luisdevux/painel-vm
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_GROUP}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
ExecStart="${NODE_BIN}" "${APP_DIR}/apps/api/dist/main.js"
Restart=always
RestartSec=3

NoNewPrivileges=false
PrivateTmp=true
ProtectHome=false
UMask=0027

LimitNOFILE=65536
MemoryMax=1G

StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SYSLOG_ID}

[Install]
WantedBy=multi-user.target
EOF
fi

echo "➡️ [systemd] Recarregando e reiniciando $SERVICE_NAME..."
run_root systemctl daemon-reload
run_root systemctl enable "$SERVICE_NAME"
run_root systemctl restart "$SERVICE_NAME"

ACTIVE_HOST="$(grep -E '^[[:space:]]*HOST=' .env | tail -n 1 | cut -d'=' -f2- | sed 's/[[:space:]]#.*//' | tr -d "\"'[:space:]" || true)"
ACTIVE_PORT="$(grep -E '^[[:space:]]*PORT=' .env | tail -n 1 | cut -d'=' -f2- | sed 's/[[:space:]]#.*//' | tr -d "\"'[:space:]" || true)"
CHECK_HOST="${ACTIVE_HOST:-127.0.0.1}"
if [ "$CHECK_HOST" = "0.0.0.0" ] || [ "$CHECK_HOST" = "::" ]; then
  CHECK_HOST="127.0.0.1"
fi
CHECK_PORT="${ACTIVE_PORT:-3006}"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -sf --max-time 3 "http://${CHECK_HOST}:${CHECK_PORT}/api/health" >/dev/null 2>&1; then
    echo "✅ [vmcontrol] Health-check OK em http://${CHECK_HOST}:${CHECK_PORT}/api/health"
    break
  fi
  sleep 1
done

echo "✅ [vmcontrol] Deploy concluído! Status:"
run_root systemctl status "$SERVICE_NAME" --no-pager -l -n 10 || true
