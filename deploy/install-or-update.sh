#!/usr/bin/env bash
set -euo pipefail

# Resolve dinamicamente o diretório raiz do repositório (funciona em qualquer usuário/caminho)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$APP_DIR"

if [ ! -f ".env" ]; then
  echo "❌ Arquivo .env não encontrado em $APP_DIR/.env"
  echo "   Copie .env.example para .env, preencha os valores e aplique chmod 600 .env."
  exit 1
fi

# Lê PANEL_SERVICE_NAME do .env (fallback: vmcontrol.service) sem executar código arbitrário
RAW_SERVICE_NAME="$(grep -E '^[[:space:]]*PANEL_SERVICE_NAME=' .env | tail -n 1 | cut -d'=' -f2- | tr -d "\"'[:space:]" || true)"
SERVICE_NAME="${RAW_SERVICE_NAME:-vmcontrol.service}"
case "$SERVICE_NAME" in
  *.service) ;;
  *) SERVICE_NAME="${SERVICE_NAME}.service" ;;
esac

echo "➡️ [vmcontrol] Atualizando e compilando em $APP_DIR (serviço: $SERVICE_NAME)..."

# Garante permissão restrita no .env
chmod 600 .env

# Carrega nvm se disponível
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1090
  . "$NVM_DIR/nvm.sh"
fi

echo "➡️ [git] Baixando última versão da branch atual..."
git pull --ff-only

echo "➡️ [npm] Instalando dependências..."
npm ci --no-audit --no-fund || npm install --no-audit --no-fund

echo "➡️ [build] Compilando shared, api e web..."
npm run build

UNIT_PATH="/etc/systemd/system/$SERVICE_NAME"
if [ ! -f "$UNIT_PATH" ] || [ "${1:-}" = "--reinstall-service" ]; then
  RUN_USER="${SUDO_USER:-$(id -un)}"
  RUN_GROUP="$(id -gn "$RUN_USER")"
  NODE_BIN="$(command -v node)"
  SYSLOG_ID="${SERVICE_NAME%.service}"

  echo "➡️ [systemd] Gerando unit dinâmica em $UNIT_PATH (user: $RUN_USER)..."
  sudo tee "$UNIT_PATH" >/dev/null <<EOF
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
ExecStart=${NODE_BIN} ${APP_DIR}/apps/api/dist/main.js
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
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
sudo systemctl restart "$SERVICE_NAME"

echo "✅ [vmcontrol] Deploy concluído! Status:"
sudo systemctl status "$SERVICE_NAME" --no-pager -l | head -n 20
