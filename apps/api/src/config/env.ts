import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  dotenv.config({ path: path.join(repoRoot, '.env') });
  dotenv.config();
}

const defaultHome = os.homedir() || '/home/ubuntu';

const emptyToUndefined = (val: unknown) => (typeof val === 'string' && val.trim() === '' ? undefined : val);

const EnvSchema = z.object({
  NODE_ENV: z.preprocess(emptyToUndefined, z.enum(['development', 'production', 'test']).default('development')),
  HOST: z.preprocess(emptyToUndefined, z.string().min(1).default('127.0.0.1')),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3006)),
  PUBLIC_ORIGIN: z.preprocess(emptyToUndefined, z.string().url().default('http://localhost:3006')),

  AUTH_MODE: z.preprocess(emptyToUndefined, z.enum(['cloudflare', 'local']).default('cloudflare')),
  LOCAL_AUTH_EMAIL: z.string().default(''),
  LOCAL_AUTH_PASSWORD: z.string().default(''),
  LOCAL_SESSION_TTL_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(900).max(2592000).default(7 * 86400),
  ),

  CF_ACCESS_TEAM_DOMAIN: z.string().default(''),
  CF_ACCESS_AUD: z.string().default(''),
  CF_ACCESS_ALLOWED_EMAILS: z.string().default(''),

  DEV_AUTH_BYPASS: z
    .preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false'))
    .transform((v) => v === 'true'),
  DEV_USER_EMAIL: z.preprocess(emptyToUndefined, z.string().email().default('dev@local.vmcontrol')),

  SUDO_COOKIE_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(16).default('dev-only-change-this-sudo-secret-key'),
  ),
  SUDO_TTL_SECONDS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(30).max(3600).default(300)),
  LOCAL_SECURITY_STORE: z.preprocess(emptyToUndefined, z.string().default('.vmcontrol/security.json')),

  MONGODB_URI: z.string().default(''),

  APLICACOES_ROOT: z.preprocess(emptyToUndefined, z.string().default(path.join(defaultHome, 'aplicacoes'))),
  KUBECONFIG_PATH: z.preprocess(emptyToUndefined, z.string().default(path.join(defaultHome, '.kube', 'config'))),
  DOCKER_SOCKET_PATH: z.preprocess(emptyToUndefined, z.string().default('/var/run/docker.sock')),
  PANEL_SERVICE_NAME: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(128).default('vmcontrol.service')),
  GARAGE_NAMESPACE: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(63).default('garage-prod')),
  GARAGE_SERVICE: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(63).default('garage-service')),
  GARAGE_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).max(63).default('garage-secrets')),
  GARAGE_S3_PUBLIC_URL: z.string().default(''),
  METRICS_COLLECT_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(2000).max(60000).default(5000),
  ),
  METRICS_FLUSH_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(10000).max(300000).default(60000),
  ),
});

export type AppEnv = z.infer<typeof EnvSchema> & {
  allowedEmails: string[];
  repoRoot: string;
  localSecurityStoreAbs: string;
};

const SAFE_SYSTEMD_SERVICE_RE = /^[a-zA-Z0-9@_.-]{1,128}$/;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.parse(raw);
  if (!SAFE_SYSTEMD_SERVICE_RE.test(parsed.PANEL_SERVICE_NAME) || parsed.PANEL_SERVICE_NAME.includes('..')) {
    throw new Error(`FATAL: PANEL_SERVICE_NAME inválido: ${parsed.PANEL_SERVICE_NAME}`);
  }
  const normalizedServiceName = parsed.PANEL_SERVICE_NAME.endsWith('.service')
    ? parsed.PANEL_SERVICE_NAME
    : `${parsed.PANEL_SERVICE_NAME}.service`;

  if (parsed.NODE_ENV === 'production') {
    if (parsed.DEV_AUTH_BYPASS) {
      throw new Error('FATAL: DEV_AUTH_BYPASS não pode ser habilitado em produção.');
    }
    if (parsed.AUTH_MODE === 'cloudflare') {
      if (!parsed.CF_ACCESS_AUD.trim()) {
        throw new Error('FATAL: CF_ACCESS_AUD é obrigatório em produção quando AUTH_MODE=cloudflare.');
      }
      try {
        const u = new URL(parsed.CF_ACCESS_TEAM_DOMAIN.trim());
        if (u.protocol !== 'https:') {
          throw new Error('invalid protocol');
        }
      } catch {
        throw new Error('FATAL: CF_ACCESS_TEAM_DOMAIN (https://...) é obrigatório em produção quando AUTH_MODE=cloudflare.');
      }
    }
    if (parsed.AUTH_MODE === 'local') {
      const hasEmail = Boolean(parsed.LOCAL_AUTH_EMAIL.trim());
      const hasPass = parsed.LOCAL_AUTH_PASSWORD.length > 0;
      if (hasEmail !== hasPass) {
        throw new Error(
          'FATAL: Em AUTH_MODE=local, informe LOCAL_AUTH_EMAIL e LOCAL_AUTH_PASSWORD juntos ou deixe ambos vazios para o setup inicial pelo navegador.',
        );
      }
      if (hasPass && parsed.LOCAL_AUTH_PASSWORD.length < 8) {
        throw new Error('FATAL: LOCAL_AUTH_PASSWORD deve ter no mínimo 8 caracteres.');
      }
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
    PANEL_SERVICE_NAME: normalizedServiceName,
    allowedEmails,
    repoRoot,
    localSecurityStoreAbs,
  };
}
