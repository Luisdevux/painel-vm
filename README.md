# VM Control v2 (`painel-vm`)

Painel de controle completo para gerenciamento de baixo nível de VM Linux (Oracle Cloud ARM64 / Ubuntu 24.04), cluster **K3s** e aplicações, projetado para rodar como serviço nativo `systemd` independente do Kubernetes.

## Arquitetura

- **`packages/shared`** — Schemas Zod e tipos TypeScript compartilhados entre frontend e backend.
- **`apps/api`** — Fastify 5 + TypeScript + Mongoose (MongoDB Atlas) em arquitetura em camadas (`presentation` → `application` → `domain` → `infrastructure`).
- **`apps/web`** — React 19 + TypeScript + Vite + Tailwind CSS v4 + **shadcn/ui** em arquitetura modular por features.
- **`deploy/`** — Unit `systemd` (`vmcontrol.service`) e scripts de build/atualização direta na VM ARM64.

## Segurança

- **SSO via Cloudflare Access**: validação criptográfica RS256 do JWT `Cf-Access-Jwt-Assertion` contra o endpoint JWKS oficial do time Cloudflare Zero Trust.
- **Modo Elevado (`sudo-mode`) por PIN**: ações destrutivas/elevadas exigem desbloqueio temporário via PIN (hash `scrypt` + rate-limit progressivo + cookie `HttpOnly; Secure; SameSite=Strict`).
- **Zero Command Injection**: todas as chamadas ao SO passam por `CommandRunner` usando `execFile`/`spawn` com argumentos em array e allowlist explícita.
- **Defesa de Filesystem (`PathPolicy`)**: resolução `realpath` contra path traversal e symlinks; modo Raiz `/` bloqueado por padrão e protegido por PIN.
- **Degradação Graciosa no MongoDB Atlas**: o painel continua 100% operacional mesmo se o banco estiver temporariamente indisponível.

## Desenvolvimento Local

```bash
cp .env.example .env
npm install
npm run build:shared
npm run dev:api   # http://127.0.0.1:3006
npm run dev:web   # http://localhost:5173 (proxy automático para API)
```

## Validação

```bash
npm run typecheck
npm test
npm run build
```
