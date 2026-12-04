# VM Control v2

Painel administrativo web completo, leve e seguro para gerenciar **qualquer servidor ou VM Linux** (Oracle Cloud, AWS, DigitalOcean, Hetzner, Contabo, Raspberry Pi, homelab) direto pelo navegador — sem precisar decorar comandos SSH no dia a dia.

> **Pensado também para quem não é especialista em DevOps:** o painel inclui um assistente passo a passo para publicar aplicações (*App Store & Deploy*), dicas explicativas `?` integradas na interface, auto-descoberta de recursos da VM e um instalador interativo em um único comando.

---

## O que o painel faz?

- **Observabilidade & Monitoramento:** CPU (total e por núcleo), RAM, Disco I/O, rede em tempo real (WebSocket), histórico de métricas, **Health-Checks HTTP com latência/SLA** (com auto-descoberta de domínios) e **Alertas** (Discord, Telegram, Webhook).
- **Central Cloudflare (sem sair do painel):** status do daemon `cloudflared`, **Analytics & Gráficos** (24h/7d via GraphQL), rotas do Tunnel, registros **DNS**, **Zero Trust Access (login SSO)**, limpeza de **Cache**, **SSL/TLS**, modo *Under Attack* e **Firewall na borda**.
- **Host Linux:** Terminal web interativo (SSH/PTY), Processos, Serviços **Systemd & Logs ao vivo**, Agendamentos (**Cron**), Pacotes **APT**, Rede & **Firewall UFW** (com detecção de invasões SSH) e **Git & Auto-Deploy**.
- **Kubernetes (K3s/K8s) & Docker:** descoberta automática de clusters via `kubeconfig` e containers via `/var/run/docker.sock` (se a VM não tiver um deles, o painel continua funcionando normalmente nos demais módulos).
- **App Store & Deploy Guiado:** publique aplicativos prontos ou sua própria aplicação (Node.js, Nginx, Caddy, Python, Go ou imagem própria) já com HTTPS via Cloudflare Tunnel, Health-Check e proteção Cloudflare Access opcional.
- **Dados, Bancos & Armazenamento:** Explorador de Arquivos (com editor de código e upload/download), **Buckets S3** compatíveis com Garage/MinIO/R2/AWS S3/B2, gerenciamento de bancos no cluster (MongoDB/PostgreSQL/Redis), Backups automatizados e **Gerenciador/Migrador do próprio MongoDB do painel**.

---

## Compatibilidade & Uso de Recursos

O painel roda como **um único processo Node.js** gerenciado pelo `systemd` (servindo API, WebSockets e interface React na mesma porta):

- **Consumo típico em produção:** ~200–250 MB de RAM · ~1–2% de CPU · ~380 MB de disco (com limite de segurança `MemoryMax=1G`).
- **Ubuntu / Debian / Raspberry Pi OS (x86_64 ou ARM64):** **100% compatível** (incluindo APT e UFW).
- **Rocky / AlmaLinux / Fedora / Arch (Linux com `systemd`):** **~90% compatível** — apenas *Pacotes APT* e *Firewall UFW* ficam indisponíveis automaticamente.
- **Windows / macOS:** indicado para desenvolvimento local ou uso dos módulos remotos (Cloudflare, Buckets S3, K8s/Docker remoto). Não administra serviços nativos do SO Windows/macOS.

---

## Instalação Rápida (em qualquer VM Linux)

Conecte via SSH na sua VM Ubuntu/Debian e execute:

```bash
git clone https://github.com/Luisdevux/painel-vm.git
cd painel-vm
bash scripts/install.sh
```

O script `scripts/install.sh` faz tudo automaticamente:
1. Instala **Node.js 20 LTS**, `git`, `curl`, `openssl` e `python3` (se ainda não estiverem instalados).
2. Pergunta de forma simples:
   - **Endereço e Porta:** use `127.0.0.1` + `3006` se for expor via Cloudflare Tunnel ou Proxy Reverso, ou `0.0.0.0` + `3006` se for acessar direto por VPN/rede local.
   - **URL de acesso (`PUBLIC_ORIGIN`):** o endereço que você vai digitar no navegador (ex.: `https://painel.seudominio.com` ou `http://192.168.1.50:3006`).
   - **Modo de Login (`AUTH_MODE`):** escolha `local` (mais simples, login por e-mail/senha no próprio painel) ou `cloudflare` (SSO do Cloudflare Zero Trust).
   - **MongoDB (`MONGODB_URI`):** **opcional** — você pode deixar em branco agora e configurar ou migrar depois direto pela aba *Configurações → Banco do Painel*.
3. Gera automaticamente a chave criptográfica (`SUDO_COOKIE_SECRET`), cria o arquivo `.env` protegido (`chmod 600`), compila o projeto e cria/inicia o serviço no `systemd`.

> **Permissão `sudo` para ações administrativas (terminal root, systemd, UFW, APT):**
> O painel só executa comandos de uma allowlist segura. Para que ações administrativas funcionem sem pedir senha interativa no terminal do servidor, o usuário configurado no serviço `systemd` (ex.: `ubuntu` ou o seu usuário Linux) precisa de permissão `NOPASSWD` no `sudoers` (em VMs Oracle Cloud e AWS EC2 isso já vem configurado por padrão para o usuário `ubuntu`).

---

## Escolhendo o Modo de Login (`AUTH_MODE`)

| Modo | Quando usar | Como funciona |
|---|---|---|
| **`AUTH_MODE=local`** | VPS comum, rede local, VPN (Tailscale/WireGuard) ou quem não usa Cloudflare Access. | Na 1ª vez que você abrir o painel no navegador, aparece a tela **Configuração Inicial** para criar seu e-mail e senha de Administrador (Owner). Depois você pode adicionar outros usuários e definir senhas em *Configurações → Usuários & Acessos*. |
| **`AUTH_MODE=cloudflare`** *(padrão)* | Quem já usa Cloudflare Tunnel + Zero Trust Access. | O login acontece na borda da Cloudflare (código OTP por e-mail / Google / GitHub) antes mesmo da requisição chegar na sua VM. O painel valida criptograficamente o token JWT RS256 da Cloudflare. |

Em **ambos os modos**, toda ação crítica dentro do painel (terminal, reiniciar serviço, alterar firewall, deploy, etc.) ainda exige seu **PIN pessoal** (*Modo Elevado*).

---

## Como Colocar o Painel Online (3 Opções)

Depois que o serviço estiver rodando na porta `3006`, escolha a forma mais adequada para você acessar pelo navegador:

### Opção 1: Cloudflare Tunnel (Recomendado — sem abrir portas no firewall)

Ideal porque você **não abre nenhuma porta de entrada** na VM e ganha HTTPS automático:

1. No `.env`, deixe `HOST=127.0.0.1`, `PORT=3006` e `PUBLIC_ORIGIN=https://painel.seudominio.com`.
2. Instale o daemon `cloudflared` na VM (pelo painel **Zero Trust → Networks → Tunnels** na Cloudflare).
3. Crie uma rota de *Public Hostname*:
   - **Subdomínio/Domínio:** `painel.seudominio.com`
   - **Service:** `HTTP` → `127.0.0.1:3006`
4. *(Opcional, se usar `AUTH_MODE=cloudflare`)* Crie um aplicativo *Self-Hosted* em **Zero Trust → Access → Applications** apontando para `painel.seudominio.com`, copie a **AUD Tag** e o **Team Domain** para o `.env` e reinicie o serviço:
   ```bash
   sudo systemctl restart vmcontrol.service
   ```

### Opção 2: Domínio Próprio com Caddy (HTTPS automático, sem Cloudflare)

Se você tem um domínio apontando para o IP público da VM (portas `80` e `443` liberadas):

1. No `.env`, use `HOST=127.0.0.1`, `PORT=3006`, `AUTH_MODE=local` e `PUBLIC_ORIGIN=https://painel.seudominio.com`.
2. Instale o [Caddy](https://caddyserver.com/docs/install) e adicione ao `/etc/caddy/Caddyfile`:
   ```caddyfile
   painel.seudominio.com {
       reverse_proxy 127.0.0.1:3006
   }
   ```
3. Recarregue o Caddy (`sudo systemctl reload caddy`). Ele gera o certificado SSL (Let's Encrypt) e suporta WebSockets automaticamente.

<details>
<summary>Prefere Nginx? Clique para ver a configuração pronta (com WebSocket)</summary>

```nginx
server {
    listen 443 ssl http2;
    server_name painel.seudominio.com;

    # Certificados SSL (ex.: gerados com certbot --nginx)
    ssl_certificate     /etc/letsencrypt/live/painel.seudominio.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/painel.seudominio.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3006;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Necessário para Terminal Web, Logs ao vivo e Métricas
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```
</details>

### Opção 3: Rede Privada / VPN (Tailscale, WireGuard ou LAN — sem domínio)

O jeito mais rápido para testes ou homelab privado:

1. No `.env`, defina `HOST=0.0.0.0` (ou o IP do Tailscale), `PORT=3006`, `AUTH_MODE=local` e `PUBLIC_ORIGIN=http://IP-DA-VM:3006`.
2. Reinicie o serviço (`sudo systemctl restart vmcontrol.service`).
3. Acesse `http://IP-DA-VM:3006` pelo navegador — na 1ª visita, crie sua conta Owner e comece a usar.

---

## Primeiros Passos Dentro do Painel

1. **Crie seu PIN pessoal:** na primeira ação protegida (ou em **Configurações → Minha Conta & PIN**), defina um PIN de 6+ caracteres. Cada usuário tem seu próprio PIN isolado.
2. **Conecte um MongoDB (opcional, mas recomendado para histórico):** em **Configurações → Banco do Painel**, você pode conectar qualquer MongoDB (MongoDB Atlas gratuito, container Docker/K3s ou servidor próprio), testar a conexão, **migrar dados em lotes** entre bancos e exportar/importar snapshots JSON.
3. **Ative a Central Cloudflare (opcional):** vá em **Domínios & Cloudflare → Config API** e informe seu *API Token*, *Account ID*, *Tunnel ID* e *Zone ID*.
   - **Permissões recomendadas ao criar o Custom Token na Cloudflare:**
     - *Conta:* `Cloudflare Tunnel: Edit`, `Access: Apps and Policies: Edit`
     - *Zona:* `DNS: Edit`, `Analytics: Read`, `Cache Purge: Purge`, `Zone Settings: Edit`, `Firewall Services: Edit`
4. **Auto-descubra seus serviços para monitoramento:** vá em **Monitoramento → Health-Checks & SLA** e clique em **Auto-descobrir** para importar domínios do Tunnel e Ingresses K8s em 1 clique.
5. **Dicas para iniciantes:** em **Configurações → Preferências**, mantenha ativada a opção **Exibir dicas explicativas para iniciantes (`?`)** para ver explicações simples sobre conceitos de Linux, Docker e Kubernetes.

---

## Como Atualizar e Fazer Rollback

O painel **nunca atualiza sozinho silenciosamente** — você decide quando atualizar:

- **Pelo próprio painel (1 clique):**
  1. Acesse **Git & Auto-Deploy**.
  2. Clique em **Checar GitHub** para ver os novos commits disponíveis.
  3. Clique em **Atualizar Painel Agora (PIN)**. O painel dispara `deploy/install-or-update.sh` via `systemd-run`, baixa o código (`git pull --ff-only`), recompila e reinicia o serviço automaticamente (~3s de reconexão).
  4. Caso queira voltar para uma versão anterior, use o botão **Rollback** em qualquer commit recente listado na tela.
- **Pelo terminal da VM:**
  ```bash
  cd ~/aplicacoes/painel-vm
  bash deploy/install-or-update.sh
  ```

> **Como funciona em VMs de outras pessoas?**
> O botão de atualização sempre consulta o `git remote origin` de onde o painel foi clonado. Se o repositório for público (ou se a VM tiver uma chave SSH autorizada no GitHub — gerável na aba *Git & Auto-Deploy*), qualquer VM recebe as atualizações ao clicar em **Checar GitHub → Atualizar**. Quem fizer um *fork* recebe atualizações do próprio fork.

---

## Segurança & Confiabilidade

- **Dupla barreira:** Autenticação (`Cloudflare Access JWT RS256` ou `AUTH_MODE=local` com `scrypt` + cookie `HttpOnly` HMAC-SHA256) + **PIN pessoal** (*Modo Elevado* com lockout após 5 tentativas).
- **Separação de papéis:** ações globais sensíveis (gerenciar usuários, resetar PINs, trocar/migrar MongoDB do painel e preferências globais) são restritas ao **Owner**.
- **Zero Command Injection:** todas as execuções de sistema usam `execFile`/`spawn` com `shell: false` e allowlist explícita (`apps/api/src/domain/policies/command-allowlist.ts`).
- **Defesa de Arquivos (`PathPolicy`):** validação `realpath` contra *path traversal* e *symlinks*, bloqueio de exclusão de pastas do sistema (`/`, `/etc`, `/home`, home do usuário).
- **Cofre Criptografado (AES-256-GCM):** tokens da Cloudflare, secrets de Buckets S3, webhooks e override da URI MongoDB ficam criptografados em repouso.
- **Proteção anti-lockout & Degradação Graciosa:** o painel impede parar/excluir o próprio serviço, `ssh` e `cloudflared`; garante porta `22/tcp` ao ativar o UFW; faz rollback automático se uma troca de MongoDB falhar; e continua operacional via armazenamento local protegido (`chmod 600`) mesmo se o MongoDB ficar offline.

---

## Referência de Variáveis de Ambiente (`.env`)

Veja todos os exemplos em [`.env.example`](.env.example):

| Variável | Padrão | Descrição |
|---|---|---|
| `NODE_ENV` | `development` | Use `production` na VM. |
| `HOST` / `PORT` | `127.0.0.1` / `3006` | Interface e porta HTTP do servidor. |
| `PUBLIC_ORIGIN` | `http://localhost:3006` | URL exata usada no navegador (proteção anti-CSRF/WebSocket). |
| `AUTH_MODE` | `cloudflare` | `cloudflare` (Zero Trust SSO) ou `local` (e-mail/senha próprios). |
| `LOCAL_AUTH_EMAIL` / `LOCAL_AUTH_PASSWORD` | *(vazio)* | Opcional em `AUTH_MODE=local`: se vazios, cria o Owner pela tela web no 1º acesso. |
| `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` | *(vazio)* | Obrigatórios em produção apenas quando `AUTH_MODE=cloudflare`. |
| `CF_ACCESS_ALLOWED_EMAILS` | *(vazio)* | E-mails Owners separados por vírgula (protegidos contra remoção). |
| `SUDO_COOKIE_SECRET` | *(gerado)* | Segredo de 64 chars hex (`openssl rand -hex 32`) usado para cookies e cofre AES-256-GCM. |
| `MONGODB_URI` | *(vazio)* | URI do MongoDB (opcional; pode ser configurada/migrada pelo painel). |
| `APLICACOES_ROOT` | `~/aplicacoes` | Pasta raiz dos projetos/repositórios na VM. |
| `KUBECONFIG_PATH` | `~/.kube/config` | Caminho do kubeconfig (faz fallback automático para `/etc/rancher/k3s/k3s.yaml`). |
| `DOCKER_SOCKET_PATH` | `/var/run/docker.sock` | Socket do Docker Engine (auto-detectado). |
| `PANEL_SERVICE_NAME` | `vmcontrol.service` | Nome da unit systemd do painel (usado na proteção anti-lockout e auto-update). |

---

## Glossário Rápido (para iniciantes em DevOps)

- **VM (Máquina Virtual):** um computador Linux rodando na nuvem (ou no seu PC/servidor) 24h por dia.
- **Systemd:** o gerenciador do Linux que liga programas automaticamente quando a VM inicia e os reinicia se caírem.
- **Proxy Reverso (Caddy / Nginx / Traefik):** um "porteiro" que recebe visitas em `https://seusite.com` (porta 443) com cadeado SSL e entrega para o programa rodando internamente (ex.: porta `3006`).
- **Cloudflare Tunnel (`cloudflared`):** um túnel criptografado que sua VM abre *de dentro para fora* até a Cloudflare — permite publicar sites com HTTPS **sem abrir nenhuma porta no firewall da VM**.
- **Docker / Kubernetes (K3s):** formas de rodar aplicações isoladas em *containers*. Docker é mais simples para apps individuais; K3s é um Kubernetes leve que gerencia vários containers, reinícios automáticos e rotas.
- **UFW (Firewall):** decide quais portas da VM podem receber conexões da internet (ex.: porta `22` para SSH, `443` para HTTPS).
- **Bucket S3:** um "disco na nuvem" para guardar arquivos, imagens e backups (compatível com AWS S3, Cloudflare R2, MinIO e Garage).

---

## Solução de Problemas Comuns

- **Ver os logs do painel na VM:**
  ```bash
  sudo journalctl -u vmcontrol.service -n 80 --no-pager
  ```
- **Erro `Origin não autorizado` ao fazer login ou abrir o terminal:**
  Verifique se `PUBLIC_ORIGIN` no `.env` bate **exatamente** com a URL da barra de endereços do navegador (incluindo `http://` ou `https://` e a porta, se houver) e reinicie o serviço.
- **Esqueci a senha em `AUTH_MODE=local`:**
  Em emergência via SSH, edite ou remova `localUsers` em `.vmcontrol/security.json` (e no documento `panel_settings` se usar MongoDB) e reinicie o serviço para reabrir a tela de configuração inicial.
- **Kubernetes aparece como desconectado:**
  Confira se o usuário do serviço consegue ler o arquivo indicado em `KUBECONFIG_PATH` (ou `/etc/rancher/k3s/k3s.yaml`).

---

## Arquitetura & Desenvolvimento Local

- **`packages/shared`** — Schemas Zod e tipos TypeScript compartilhados.
- **`apps/api`** — Fastify 5 + TypeScript + Mongoose em camadas (`presentation` → `application` → `domain` → `infrastructure`).
- **`apps/web`** — React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui.
- **`scripts/install.sh`** & **`deploy/install-or-update.sh`** — Instalador universal e script de atualização dinâmica.

```bash
cp .env.example .env
npm install
npm run build:shared
npm run dev:api   # API em http://127.0.0.1:3006
npm run dev:web   # Frontend em http://localhost:5173 (proxy automático para API)
```

### Validação & Testes

```bash
npm run typecheck
npm test
npm run build
```
