import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3006),
  PUBLIC_ORIGIN: z.string().url().default('https://luisfelipe.dpdns.org'),

  CF_ACCESS_TEAM_DOMAIN: z.string().url().default('https://luisfelipevm.cloudflareaccess.com'),
  CF_ACCESS_AUD: z.string().default(''),
  CF_ACCESS_ALLOWED_EMAILS: z.string().default(''),

  DEV_AUTH_BYPASS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  DEV_USER_EMAIL: z.string().email().default('dev@local.vmcontrol'),

  SUDO_COOKIE_SECRET: z.string().min(16).default('dev-only-change-this-sudo-secret-key'),
  SUDO_TTL_SECONDS: z.coerce.number().int().min(30).max(1800).default(300),
  LOCAL_SECURITY_STORE: z.string().default('.vmcontrol/security.json'),

  MONGODB_URI: z.string().default(''),

  APLICACOES_ROOT: z.string().default('/home/ubuntu/aplicacoes'),
  KUBECONFIG_PATH: z.string().default('/home/ubuntu/.kube/config'),
  DOCKER_SOCKET_PATH: z.string().default('/var/run/docker.sock'),
  METRICS_COLLECT_INTERVAL_MS: z.coerce.number().int().min(2000).max(60000).default(5000),
  METRICS_FLUSH_INTERVAL_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
});

export type AppEnv = z.infer<typeof EnvSchema> & {
  allowedEmails: string[];
  repoRoot: string;
  localSecurityStoreAbs: string;
};

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.parse(raw);

  if (parsed.NODE_ENV === 'production') {
    if (parsed.DEV_AUTH_BYPASS) {
      throw new Error('FATAL: DEV_AUTH_BYPASS não pode ser habilitado em produção.');
    }
    if (!parsed.CF_ACCESS_AUD.trim()) {
      throw new Error('FATAL: CF_ACCESS_AUD é obrigatório em produção.');
    }
    if (
      parsed.SUDO_COOKIE_SECRET.length < 32 ||
      parsed.SUDO_COOKIE_SECRET.includes('dev-only') ||
      parsed.SUDO_COOKIE_SECRET.includes('troque-por')
    ) {
      throw new Error('FATAL: defina um SUDO_COOKIE_SECRET aleatório forte (>= 32 chars) em produção.');
    }
  }

  const allowedEmails = parsed.CF_ACCESS_ALLOWED_EMAILS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const localSecurityStoreAbs = path.isAbsolute(parsed.LOCAL_SECURITY_STORE)
    ? parsed.LOCAL_SECURITY_STORE
    : path.resolve(repoRoot, parsed.LOCAL_SECURITY_STORE);

  return {
    ...parsed,
    allowedEmails,
    repoRoot,
    localSecurityStoreAbs,
  };
}
