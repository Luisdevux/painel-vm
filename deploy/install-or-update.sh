#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/home/ubuntu/aplicacoes/painel-vm"
SERVICE_NAME="vmcontrol.service"

echo "➡️ [vmcontrol] Atualizando e compilando direto na VM ARM64..."

if [ ! -d "$APP_DIR" ]; then
  echo "❌ Diretório $APP_DIR não encontrado. Clone o repositório antes de executar."
  exit 1
fi

cd "$APP_DIR"

if [ ! -f ".env" ]; then
  echo "❌ Arquivo .env não encontrado em $APP_DIR/.env"
  echo "   Copie .env.example para .env, preencha os valores e aplique chmod 600 .env."
  exit 1
fi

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

echo "➡️ [systemd] Instalando/atualizando unit $SERVICE_NAME..."
sudo cp deploy/vmcontrol.service /etc/systemd/system/$SERVICE_NAME
sudo systemctl daemon-reload
sudo systemctl enable $SERVICE_NAME
sudo systemctl restart $SERVICE_NAME

echo "✅ [vmcontrol] Deploy concluído! Status:"
sudo systemctl status $SERVICE_NAME --no-pager -l | head -n 20
