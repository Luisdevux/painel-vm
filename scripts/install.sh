#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# VM Control v2 — Instalador Universal para VMs Linux (Ubuntu/Debian, ARM64/x86_64)
#
# Uso interativo:
#   bash scripts/install.sh
#
# Uso não-interativo (exemplo com login local sem Cloudflare Access):
#   NON_INTERACTIVE=1 AUTH_MODE=local PUBLIC_ORIGIN=http://192.168.1.50:3006 \
#     PORT=3006 HOST=0.0.0.0 bash scripts/install.sh
# ==============================================================================

run_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo "$@"
  fi
}

run_root_preserve_env() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -E "$@"
  fi
}

quote_env() {
  local v="$1"
  v="${v//\\/\\\\}"
  v="${v//\"/\\\"}"
  printf '"%s"' "$v"
}

REPO_URL="${REPO_URL:-https://github.com/Luisdevux/painel-vm.git}"
RUN_USER="${SUDO_USER:-$(id -un)}"
RUN_GROUP="$(id -gn "$RUN_USER")"
USER_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6 || echo "$HOME")"
DEFAULT_APPS_ROOT="${USER_HOME}/aplicacoes"
DEFAULT_INSTALL_DIR="${DEFAULT_APPS_ROOT}/painel-vm"

# Se executado já de dentro de um clone do repositório (compatível também com curl | bash)
SCRIPT_SOURCE="${BASH_SOURCE[0]:-}"
if [ -n "$SCRIPT_SOURCE" ] && [ -f "$SCRIPT_SOURCE" ]; then
  SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_SOURCE")" && pwd)"
  if [ -f "$SCRIPT_DIR/../package.json" ] && grep -q '"painel-vm"' "$SCRIPT_DIR/../package.json" 2>/dev/null; then
    DEFAULT_INSTALL_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
  fi
fi

INSTALL_DIR="${INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"
NON_INTERACTIVE="${NON_INTERACTIVE:-0}"

prompt() {
  local var_name="$1"
  local label="$2"
  local default_val="$3"
  local current_val="${!var_name:-}"
  if [ -n "$current_val" ] || [ "$NON_INTERACTIVE" = "1" ]; then
    printf -v "$var_name" '%s' "${current_val:-$default_val}"
    return
  fi
  local answer=""
  read -r -p "${label} [${default_val}]: " answer || true
  printf -v "$var_name" '%s' "${answer:-$default_val}"
}

read_env_val() {
  local key="$1"
  local fallback="$2"
  local raw
  raw="$(grep -E "^[[:space:]]*${key}=" .env | tail -n 1 | cut -d'=' -f2- || true)"
  # Remove aspas externas sem corromper '#' dentro de valores entre aspas
  if [[ "$raw" == \"*\" ]]; then
    raw="${raw#\"}"
    raw="${raw%\"}"
  elif [[ "$raw" == \'*\' ]]; then
    raw="${raw#\'}"
    raw="${raw%\'}"
  else
    raw="$(printf '%s' "$raw" | sed 's/[[:space:]]#.*//' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  fi
  printf '%s' "${raw:-$fallback}"
}

echo "======================================================================"
echo "  VM Control v2 — Instalador Universal"
echo "  Host: $(hostname) ($(uname -m)) · Usuário: ${RUN_USER}"
echo "======================================================================"

# 1. Dependências básicas (apt-get se disponível)
if command -v apt-get >/dev/null 2>&1; then
  MISSING_PKGS=()
  command -v git >/dev/null 2>&1 || MISSING_PKGS+=(git)
  command -v curl >/dev/null 2>&1 || MISSING_PKGS+=(curl)
  command -v openssl >/dev/null 2>&1 || MISSING_PKGS+=(openssl)
  command -v python3 >/dev/null 2>&1 || MISSING_PKGS+=(python3)
  if [ "${#MISSING_PKGS[@]}" -gt 0 ]; then
    echo "➡️ Instalando pacotes base: ${MISSING_PKGS[*]}..."
    run_root apt-get update -qq
    run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${MISSING_PKGS[@]}"
  fi
fi

# 2. Verifica / instala Node.js 22+
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  if [ "${NODE_MAJOR:-0}" -lt 22 ]; then
    NEED_NODE=1
  fi
fi

if [ "$NEED_NODE" = "1" ]; then
  if command -v apt-get >/dev/null 2>&1; then
    echo "➡️ Instalando Node.js 22 LTS..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | run_root_preserve_env bash -
    run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs
  else
    echo "❌ Node.js 22+ é obrigatório (requerido pelo cliente Kubernetes/undici). Instale Node.js 22+ manualmente e execute novamente."
    exit 1
  fi
fi

NODE_BIN="$(command -v node)"
echo "✓ Node.js detectado: $($NODE_BIN -v) ($NODE_BIN)"

# 3. Clone ou atualização do repositório
APPS_PARENT_DIR="$(dirname "$INSTALL_DIR")"
mkdir -p "$APPS_PARENT_DIR"
if [ "$(id -u)" -eq 0 ] && [ "$RUN_USER" != "root" ]; then
  chown "${RUN_USER}:${RUN_GROUP}" "$APPS_PARENT_DIR" || true
fi
if [ ! -d "$INSTALL_DIR/.git" ]; then
  echo "➡️ Clonando VM Control em $INSTALL_DIR..."
  git clone "$REPO_URL" "$INSTALL_DIR"
else
  echo "✓ Repositório já presente em $INSTALL_DIR"
fi
cd "$INSTALL_DIR"

# 4. Auto-detecção de caminhos e configuração do .env (verifica leitura como RUN_USER, não root)
DETECTED_KUBECONFIG="${USER_HOME}/.kube/config"
K3S_READABLE_BY_USER=0
if [ "$(id -u)" -eq 0 ] && [ "$RUN_USER" != "root" ]; then
  if su -s /bin/sh "$RUN_USER" -c '[ -r /etc/rancher/k3s/k3s.yaml ]' 2>/dev/null; then
    K3S_READABLE_BY_USER=1
  fi
elif [ -r "/etc/rancher/k3s/k3s.yaml" ]; then
  K3S_READABLE_BY_USER=1
fi
if [ ! -f "$DETECTED_KUBECONFIG" ] && [ "$K3S_READABLE_BY_USER" -eq 1 ]; then
  DETECTED_KUBECONFIG="/etc/rancher/k3s/k3s.yaml"
fi

if [ -f ".env" ] && [ "${OVERWRITE_ENV:-0}" != "1" ]; then
  echo "✓ Arquivo .env existente detectado — mantendo configurações atuais (defina OVERWRITE_ENV=1 para recriar)."
else
  echo ""
  echo "➡️ Configurando variáveis de ambiente (.env):"
  prompt HOST "Endereço de bind (127.0.0.1 para Tunnel/Proxy ou 0.0.0.0 para LAN)" "127.0.0.1"
  prompt PORT "Porta HTTP do painel" "3006"

  DEFAULT_ORIGIN="http://localhost:${PORT}"
  if [ "$HOST" = "0.0.0.0" ]; then
    LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
    if [ -n "$LAN_IP" ]; then
      DEFAULT_ORIGIN="http://${LAN_IP}:${PORT}"
    fi
  fi
  prompt PUBLIC_ORIGIN "URL pública/de acesso (ex: https://painel.seudominio.com ou http://IP:3006)" "$DEFAULT_ORIGIN"
  prompt AUTH_MODE "Modo de autenticação (cloudflare ou local)" "local"

  CF_ACCESS_TEAM_DOMAIN="${CF_ACCESS_TEAM_DOMAIN:-}"
  CF_ACCESS_AUD="${CF_ACCESS_AUD:-}"
  CF_ACCESS_ALLOWED_EMAILS="${CF_ACCESS_ALLOWED_EMAILS:-}"
  LOCAL_AUTH_EMAIL="${LOCAL_AUTH_EMAIL:-}"
  LOCAL_AUTH_PASSWORD="${LOCAL_AUTH_PASSWORD:-}"

  if [ "$AUTH_MODE" = "cloudflare" ]; then
    prompt CF_ACCESS_TEAM_DOMAIN "Cloudflare Access Team Domain (https://sua-equipe.cloudflareaccess.com)" ""
    prompt CF_ACCESS_AUD "Cloudflare Access AUD Tag" ""
    prompt CF_ACCESS_ALLOWED_EMAILS "E-mails Owners autorizados (separados por vírgula)" ""
  else
    AUTH_MODE="local"
    echo "ℹ️ Modo local selecionado: se deixar e-mail/senha em branco, você cria o Owner na 1ª visita pelo navegador."
    prompt LOCAL_AUTH_EMAIL "E-mail do Owner inicial (opcional)" ""
    if [ -n "$LOCAL_AUTH_EMAIL" ] && [ -z "$LOCAL_AUTH_PASSWORD" ] && [ "$NON_INTERACTIVE" != "1" ]; then
      read -r -s -p "Senha inicial do Owner (mín. 8 chars, opcional): " LOCAL_AUTH_PASSWORD || true
      echo ""
    fi
  fi

  prompt MONGODB_URI "MongoDB URI (opcional — pode configurar depois pelo painel)" ""
  prompt APLICACOES_ROOT "Diretório raiz das aplicações" "$DEFAULT_APPS_ROOT"
  prompt KUBECONFIG_PATH "Caminho do kubeconfig (K3s/K8s)" "$DETECTED_KUBECONFIG"
  prompt PANEL_SERVICE_NAME "Nome do serviço systemd" "vmcontrol.service"

  case "$PANEL_SERVICE_NAME" in
    *.service) ;;
    *) PANEL_SERVICE_NAME="${PANEL_SERVICE_NAME}.service" ;;
  esac

  if ! [[ "$PANEL_SERVICE_NAME" =~ ^[a-zA-Z0-9@_.-]{1,128}$ ]] || [[ "$PANEL_SERVICE_NAME" == *".."* ]]; then
    echo "❌ Nome de serviço systemd inválido: $PANEL_SERVICE_NAME"
    exit 1
  fi

  SUDO_COOKIE_SECRET="$(openssl rand -hex 32)"

  # Cria .env já com umask 077 e segredos entre aspas (preserva '#' em senhas/URIs)
  (
    umask 077
    cat > .env <<EOF
NODE_ENV=production
HOST=${HOST}
PORT=${PORT}
PUBLIC_ORIGIN=$(quote_env "${PUBLIC_ORIGIN}")

AUTH_MODE=${AUTH_MODE}
LOCAL_AUTH_EMAIL=$(quote_env "${LOCAL_AUTH_EMAIL}")
LOCAL_AUTH_PASSWORD=$(quote_env "${LOCAL_AUTH_PASSWORD}")
LOCAL_SESSION_TTL_SECONDS=604800

CF_ACCESS_TEAM_DOMAIN=$(quote_env "${CF_ACCESS_TEAM_DOMAIN}")
CF_ACCESS_AUD=$(quote_env "${CF_ACCESS_AUD}")
CF_ACCESS_ALLOWED_EMAILS=$(quote_env "${CF_ACCESS_ALLOWED_EMAILS}")

DEV_AUTH_BYPASS=false
SUDO_COOKIE_SECRET=$(quote_env "${SUDO_COOKIE_SECRET}")
SUDO_TTL_SECONDS=900
LOCAL_SECURITY_STORE=.vmcontrol/security.json

MONGODB_URI=$(quote_env "${MONGODB_URI}")

APLICACOES_ROOT=$(quote_env "${APLICACOES_ROOT}")
KUBECONFIG_PATH=$(quote_env "${KUBECONFIG_PATH}")
DOCKER_SOCKET_PATH=/var/run/docker.sock
PANEL_SERVICE_NAME=${PANEL_SERVICE_NAME}
METRICS_COLLECT_INTERVAL_MS=5000
METRICS_FLUSH_INTERVAL_MS=60000
EOF
  )
  chmod 600 .env
  echo "✓ Arquivo .env criado com permissão 0600."
fi

# 5. Instalação de dependências e build
echo "➡️ Instalando dependências npm..."
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund --no-save
fi

echo "➡️ Compilando shared, api e web..."
npm run build

# Se o instalador foi executado com sudo, devolve a posse da pasta, raiz de apps e .env para RUN_USER
if [ "$(id -u)" -eq 0 ] && [ "$RUN_USER" != "root" ]; then
  chown "${RUN_USER}:${RUN_GROUP}" "$APPS_PARENT_DIR" || true
  chown -R "${RUN_USER}:${RUN_GROUP}" "$INSTALL_DIR"
fi

# 6. Serviço systemd dinâmico
SERVICE_NAME="$(read_env_val PANEL_SERVICE_NAME vmcontrol.service)"
case "$SERVICE_NAME" in
  *.service) ;;
  *) SERVICE_NAME="${SERVICE_NAME}.service" ;;
esac
if ! [[ "$SERVICE_NAME" =~ ^[a-zA-Z0-9@_.-]{1,128}$ ]] || [[ "$SERVICE_NAME" == *".."* ]]; then
  echo "❌ PANEL_SERVICE_NAME inválido no .env: $SERVICE_NAME"
  exit 1
fi
SYSLOG_ID="${SERVICE_NAME%.service}"
UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}"

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  echo "➡️ Instalando serviço systemd em ${UNIT_PATH}..."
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
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${INSTALL_DIR}/.env
ExecStart="${NODE_BIN}" "${INSTALL_DIR}/apps/api/dist/main.js"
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

  run_root systemctl daemon-reload
  run_root systemctl enable "$SERVICE_NAME"
  run_root systemctl restart "$SERVICE_NAME"

  echo "➡️ Verificando saúde da API..."
  ACTIVE_HOST="$(read_env_val HOST 127.0.0.1)"
  ACTIVE_PORT="$(read_env_val PORT 3006)"
  CHECK_HOST="$ACTIVE_HOST"
  if [ "$CHECK_HOST" = "0.0.0.0" ] || [ "$CHECK_HOST" = "::" ]; then
    CHECK_HOST="127.0.0.1"
  fi

  HEALTH_OK=0
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -sf --max-time 3 "http://${CHECK_HOST}:${ACTIVE_PORT}/api/health" >/dev/null 2>&1; then
      HEALTH_OK=1
      break
    fi
    sleep 1
  done

  if [ "$HEALTH_OK" -eq 1 ]; then
    echo "✅ VM Control ativo e respondendo em http://${CHECK_HOST}:${ACTIVE_PORT}!"
  else
    echo "⚠️ Serviço iniciado, mas /api/health não respondeu em 10s. Verifique com: journalctl -u ${SERVICE_NAME} -n 50"
  fi
else
  echo "⚠️ systemd não detectado neste ambiente. Inicie manualmente com: node ${INSTALL_DIR}/apps/api/dist/main.js"
fi

echo ""
echo "======================================================================"
echo "  Instalação concluída!"
echo "  Serviço: ${SERVICE_NAME} · Diretório: ${INSTALL_DIR}"
echo "  Logs:    sudo journalctl -u ${SERVICE_NAME} -f"
echo "======================================================================"
