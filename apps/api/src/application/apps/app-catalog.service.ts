import crypto from 'node:crypto';
import type { AppCatalogItem, ResourcePreset } from '@vmcontrol/shared';

export interface ResourceProfile {
  k8s: {
    cpuRequest: string;
    memRequest: string;
    cpuLimit: string;
    memLimit: string;
  };
  docker: {
    memLimit: string;
    cpus: string;
  };
}

export const RESOURCE_PROFILES: Record<ResourcePreset, ResourceProfile> = {
  economic: {
    k8s: { cpuRequest: '50m', memRequest: '128Mi', cpuLimit: '300m', memLimit: '384Mi' },
    docker: { memLimit: '384m', cpus: '0.50' },
  },
  standard: {
    k8s: { cpuRequest: '100m', memRequest: '256Mi', cpuLimit: '750m', memLimit: '768Mi' },
    docker: { memLimit: '768m', cpus: '1.00' },
  },
  intense: {
    k8s: { cpuRequest: '250m', memRequest: '512Mi', cpuLimit: '1500m', memLimit: '1536Mi' },
    docker: { memLimit: '1536m', cpus: '2.00' },
  },
};

export interface CatalogRuntimeSpec {
  item: AppCatalogItem;
  command?: string[];
  args?: string[];
  extraPorts?: Array<{ name: string; port: number }>;
  dockerHealthcheck?: string[];
}

const CATALOG_SPECS: readonly CatalogRuntimeSpec[] = [
  {
    item: {
      id: 'n8n',
      name: 'n8n Automação',
      category: 'Automação',
      tagline: 'Fluxos e integrações no-code (alternativa self-hosted ao Zapier/Make)',
      description:
        'Crie automações conectando webhooks, WhatsApp, Discord, Google Sheets e APIs sem pagar por execução.',
      image: 'n8nio/n8n:latest',
      defaultPort: 5678,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: true,
      defaultStorageSize: '2Gi',
      mountPath: '/home/node/.n8n',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'GENERIC_TIMEZONE',
          label: 'Fuso Horário dos Fluxos',
          description: 'Usado nos gatilhos agendados dentro do n8n.',
          kind: 'text',
          required: false,
          defaultValue: 'America/Sao_Paulo',
          autoGenerateSecret: false,
          placeholder: 'America/Sao_Paulo',
          isSecret: false,
        },
        {
          key: 'N8N_ENCRYPTION_KEY',
          label: 'Chave de Criptografia das Credenciais',
          description: 'Deixe em branco para gerar automaticamente uma chave forte e segura.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente se vazio',
          isSecret: true,
        },
      ],
    },
  },
  {
    item: {
      id: 'uptime-kuma',
      name: 'Uptime Kuma',
      category: 'Monitoramento',
      tagline: 'Página de status pública e monitor visual de sites e portas',
      description:
        'Acompanhe disponibilidade de sites, APIs, DNS e certificados SSL com páginas públicas elegantes.',
      image: 'louislam/uptime-kuma:1',
      defaultPort: 3001,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: true,
      defaultStorageSize: '1Gi',
      mountPath: '/app/data',
      defaultPreset: 'economic',
      fields: [],
    },
  },
  {
    item: {
      id: 'grafana',
      name: 'Grafana OSS',
      category: 'Observabilidade',
      tagline: 'Dashboards avançados para métricas, bancos de dados e alertas',
      description:
        'Conecte PostgreSQL, Prometheus, MongoDB ou APIs JSON e monte painéis visuais em minutos.',
      image: 'grafana/grafana-oss:latest',
      defaultPort: 3000,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: true,
      defaultStorageSize: '2Gi',
      mountPath: '/var/lib/grafana',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'GF_SECURITY_ADMIN_USER',
          label: 'Usuário Administrador',
          description: 'Login inicial do Grafana.',
          kind: 'text',
          required: true,
          defaultValue: 'admin',
          autoGenerateSecret: false,
          placeholder: 'admin',
          isSecret: false,
        },
        {
          key: 'GF_SECURITY_ADMIN_PASSWORD',
          label: 'Senha do Administrador',
          description: 'Deixe em branco para gerar uma senha forte automaticamente.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente',
          isSecret: true,
        },
      ],
    },
  },
  {
    item: {
      id: 'minio',
      name: 'MinIO S3 Storage',
      category: 'Armazenamento',
      tagline: 'Servidor de arquivos e backups 100% compatível com Amazon S3',
      description:
        'Armazene imagens, uploads de aplicativos e backups com interface web administrativa pronta.',
      image: 'minio/minio:latest',
      defaultPort: 9001,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: true,
      defaultStorageSize: '10Gi',
      mountPath: '/data',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'MINIO_ROOT_USER',
          label: 'Usuário Root MinIO',
          description: 'Mínimo 3 caracteres.',
          kind: 'text',
          required: true,
          defaultValue: 'minioadmin',
          autoGenerateSecret: false,
          placeholder: 'minioadmin',
          isSecret: false,
        },
        {
          key: 'MINIO_ROOT_PASSWORD',
          label: 'Senha Root MinIO',
          description: 'Mínimo 8 caracteres — gerada automaticamente se deixada vazia.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente',
          isSecret: true,
        },
      ],
    },
    args: ['server', '/data', '--console-address', ':9001'],
    extraPorts: [{ name: 's3-api', port: 9000 }],
  },
  {
    item: {
      id: 'adminer',
      name: 'Adminer Web DB',
      category: 'Banco de Dados',
      tagline: 'Interface web leve para consultar PostgreSQL, MySQL, MariaDB e Mongo',
      description:
        'Gerencie tabelas e rode queries pelo navegador sem precisar instalar clientes desktop.',
      image: 'adminer:latest',
      defaultPort: 8080,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: false,
      defaultStorageSize: '1Gi',
      mountPath: '/data',
      defaultPreset: 'economic',
      fields: [
        {
          key: 'ADMINER_DESIGN',
          label: 'Tema Visual',
          description: 'Aparência da interface web do Adminer.',
          kind: 'select',
          required: false,
          defaultValue: 'pepa-linha-dark',
          autoGenerateSecret: false,
          placeholder: 'pepa-linha-dark',
          options: ['pepa-linha-dark', 'dracula', 'nette', 'hydra'],
          isSecret: false,
        },
      ],
    },
  },
  {
    item: {
      id: 'wordpress',
      name: 'WordPress',
      category: 'Web & CMS',
      tagline: 'Site, blog ou loja virtual pronto para publicar com domínio HTTPS',
      description:
        'Conecte a um banco MySQL/MariaDB existente (ou informe os dados de conexão abaixo) e publique em 1 clique.',
      image: 'wordpress:php8.3-apache',
      defaultPort: 80,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: true,
      defaultStorageSize: '5Gi',
      mountPath: '/var/www/html',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'WORDPRESS_DB_HOST',
          label: 'Host do Banco MySQL/MariaDB',
          description: 'Ex.: mysql-svc.apps.svc.cluster.local:3306',
          kind: 'text',
          required: true,
          defaultValue: '',
          autoGenerateSecret: false,
          placeholder: 'mysql-svc:3306',
          isSecret: false,
        },
        {
          key: 'WORDPRESS_DB_NAME',
          label: 'Nome do Banco',
          description: 'Schema usado pelo WordPress.',
          kind: 'text',
          required: true,
          defaultValue: 'wordpress',
          autoGenerateSecret: false,
          placeholder: 'wordpress',
          isSecret: false,
        },
        {
          key: 'WORDPRESS_DB_USER',
          label: 'Usuário do Banco',
          description: 'Usuário com permissão no banco informado.',
          kind: 'text',
          required: true,
          defaultValue: 'wpuser',
          autoGenerateSecret: false,
          placeholder: 'wpuser',
          isSecret: false,
        },
        {
          key: 'WORDPRESS_DB_PASSWORD',
          label: 'Senha do Banco',
          description: 'Armazenada como Secret protegido.',
          kind: 'password',
          required: true,
          defaultValue: '',
          autoGenerateSecret: false,
          placeholder: 'Senha do banco',
          isSecret: true,
        },
      ],
    },
  },
  {
    item: {
      id: 'postgres',
      name: 'PostgreSQL 16',
      category: 'Banco de Dados',
      tagline: 'Banco de dados relacional robusto com volume persistente interno',
      description:
        'Ideal para APIs Node, Python, Go e projetos web. Mantido privado na rede interna por segurança.',
      image: 'postgres:16-alpine',
      defaultPort: 5432,
      defaultNamespace: 'apps',
      allowPublicExpose: false,
      supportsStorage: true,
      defaultStorageSize: '5Gi',
      mountPath: '/var/lib/postgresql/data',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'POSTGRES_USER',
          label: 'Usuário Principal',
          description: 'Superusuário criado na inicialização.',
          kind: 'text',
          required: true,
          defaultValue: 'postgres',
          autoGenerateSecret: false,
          placeholder: 'postgres',
          isSecret: false,
        },
        {
          key: 'POSTGRES_DB',
          label: 'Banco Inicial',
          description: 'Nome do banco criado automaticamente.',
          kind: 'text',
          required: true,
          defaultValue: 'appdb',
          autoGenerateSecret: false,
          placeholder: 'appdb',
          isSecret: false,
        },
        {
          key: 'POSTGRES_PASSWORD',
          label: 'Senha do Banco',
          description: 'Deixe vazio para gerar uma senha criptográfica forte automaticamente.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente',
          isSecret: true,
        },
      ],
    },
    dockerHealthcheck: ['CMD-SHELL', 'pg_isready -U ${POSTGRES_USER:-postgres}'],
  },
  {
    item: {
      id: 'mongodb',
      name: 'MongoDB 7',
      category: 'Banco de Dados',
      tagline: 'Banco NoSQL orientado a documentos com volume persistente',
      description:
        'Excelente para APIs rápidas, bots e microsserviços. Mantido privado na rede interna.',
      image: 'mongo:7',
      defaultPort: 27017,
      defaultNamespace: 'apps',
      allowPublicExpose: false,
      supportsStorage: true,
      defaultStorageSize: '5Gi',
      mountPath: '/data/db',
      defaultPreset: 'standard',
      fields: [
        {
          key: 'MONGO_INITDB_ROOT_USERNAME',
          label: 'Usuário Root',
          description: 'Usuário administrador do MongoDB.',
          kind: 'text',
          required: true,
          defaultValue: 'root',
          autoGenerateSecret: false,
          placeholder: 'root',
          isSecret: false,
        },
        {
          key: 'MONGO_INITDB_ROOT_PASSWORD',
          label: 'Senha Root',
          description: 'Gerada automaticamente com CSPRNG se deixada vazia.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente',
          isSecret: true,
        },
      ],
    },
    dockerHealthcheck: ['CMD', 'mongosh', '--eval', "db.adminCommand('ping')"],
  },
  {
    item: {
      id: 'redis',
      name: 'Redis 7',
      category: 'Cache / Fila',
      tagline: 'Cache em memória e filas ultrarrápidas com persistência AOF',
      description:
        'Acelere sessões, filas BullMQ e cache de APIs. Protegido por senha forte e acesso interno.',
      image: 'redis:7-alpine',
      defaultPort: 6379,
      defaultNamespace: 'apps',
      allowPublicExpose: false,
      supportsStorage: true,
      defaultStorageSize: '1Gi',
      mountPath: '/data',
      defaultPreset: 'economic',
      fields: [
        {
          key: 'REDIS_PASSWORD',
          label: 'Senha do Redis',
          description: 'Gerada automaticamente se deixada vazia.',
          kind: 'password',
          required: false,
          defaultValue: '',
          autoGenerateSecret: true,
          placeholder: 'Gerada automaticamente',
          isSecret: true,
        },
      ],
    },
    command: ['sh', '-c', 'exec redis-server --appendonly yes --requirepass "$REDIS_PASSWORD"'],
    dockerHealthcheck: ['CMD-SHELL', 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli ping | grep -q PONG'],
  },
  {
    item: {
      id: 'custom',
      name: 'Aplicação Personalizada',
      category: 'Personalizado',
      tagline: 'Suba qualquer imagem Docker Hub, GHCR ou GitLab (Node, API, Python, Go, Nginx, Caddy)',
      description:
        'Escolha o perfil inicial (sua imagem própria, Node.js, Nginx, Caddy, Python ou Go), defina porta, variáveis e o Ingress (Traefik ou NGINX).',
      image: '',
      defaultPort: 3000,
      defaultNamespace: 'apps',
      allowPublicExpose: true,
      supportsStorage: false,
      defaultStorageSize: '1Gi',
      mountPath: '/data',
      defaultPreset: 'standard',
      fields: [],
    },
  },
];

export class AppCatalogService {
  listItems(): AppCatalogItem[] {
    return CATALOG_SPECS.map((s) => s.item);
  }

  getSpec(templateId: string): CatalogRuntimeSpec | null {
    return CATALOG_SPECS.find((s) => s.item.id === templateId) ?? null;
  }

  generateStrongSecret(bytes = 18): string {
    // Base64url sem símbolos problemáticos em URLs/connection strings/shells
    return crypto.randomBytes(bytes).toString('base64url').replace(/[-_]/g, 'A').slice(0, 24);
  }
}
