import { StringDecoder } from 'node:string_decoder';
import { CORE_SCHEMA, load as loadYaml } from 'js-yaml';
import { ForbiddenError, ValidationError } from '../errors/app-error.js';
import { assertValidOciImage } from './k8s-validators.js';

const DOCKER_ID_OR_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const DOCKER_IMAGE_ID_RE = /^(sha256:)?[a-f0-9]{12,64}$/i;
const STACK_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const SENSITIVE_ENV_RE = /(pass|passwd|pwd|secret|token|key|uri|auth|cred|private|dsn|cookie)/i;

export const SYSTEM_DOCKER_NETWORKS = new Set(['bridge', 'host', 'none']);
export const ALLOWED_DOCKER_EXEC_SHELLS = new Set(['sh', 'bash', 'ash']);

export function assertValidDockerId(value: string, label = 'recurso'): string {
  const trimmed = value.trim();
  if (!DOCKER_ID_OR_NAME_RE.test(trimmed)) {
    throw new ValidationError(`Identificador Docker de ${label} inválido: "${value}".`);
  }
  return trimmed;
}

export function assertValidDockerImageTarget(value: string): string {
  const trimmed = value.trim();
  if (DOCKER_IMAGE_ID_RE.test(trimmed)) return trimmed;
  return assertValidOciImage(trimmed);
}

export function assertValidStackName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  if (!STACK_NAME_RE.test(trimmed)) {
    throw new ValidationError(
      `Nome de stack inválido ("${name}"). Use letras minúsculas, números, hífen ou underscore.`,
    );
  }
  return trimmed;
}

export function assertSafeDockerShell(shell?: string): string {
  const chosen = (shell ?? 'sh').trim();
  if (!ALLOWED_DOCKER_EXEC_SHELLS.has(chosen)) {
    throw new ValidationError(`Shell não permitido para Docker exec: ${chosen}. Use sh, bash ou ash.`);
  }
  return chosen;
}

export function assertNotSystemDockerNetwork(networkName: string): void {
  if (SYSTEM_DOCKER_NETWORKS.has(networkName.trim().toLowerCase())) {
    throw new ForbiddenError(`A rede de sistema Docker "${networkName}" não pode ser removida.`);
  }
}

/**
 * OWASP A03/A08: valida docker-compose.yml sob CORE_SCHEMA (impede tags JS arbitrárias
 * e aceita escalares vazios como `volumes:\n  pgdata:`) garantindo estrutura mínima de serviços.
 */
export function assertSafeComposeYaml(yamlText: string): { services: string[] } {
  let parsed: unknown;
  try {
    parsed = loadYaml(yamlText, { schema: CORE_SCHEMA });
  } catch (err) {
    throw new ValidationError(
      `YAML de Docker Compose inválido: ${err instanceof Error ? err.message : 'erro de sintaxe'}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('O arquivo Compose precisa ser um objeto YAML válido.');
  }

  const obj = parsed as Record<string, unknown>;
  const servicesObj = obj.services;
  if (!servicesObj || typeof servicesObj !== 'object' || Array.isArray(servicesObj)) {
    throw new ValidationError('O arquivo Compose precisa declarar o bloco "services".');
  }

  const services = Object.keys(servicesObj as Record<string, unknown>);
  if (services.length === 0) {
    throw new ValidationError('Declare ao menos um serviço em "services".');
  }

  return { services };
}

/**
 * OWASP A02: mascara valores de variáveis de ambiente sensíveis na inspeção de containers.
 */
export function maskContainerEnv(
  envList: readonly string[],
): Array<{ key: string; value: string; masked: boolean }> {
  return envList.map((entry) => {
    const eqIdx = entry.indexOf('=');
    const key = eqIdx >= 0 ? entry.slice(0, eqIdx) : entry;
    const rawValue = eqIdx >= 0 ? entry.slice(eqIdx + 1) : '';
    const sensitive = SENSITIVE_ENV_RE.test(key);
    return {
      key,
      value: sensitive ? '••••••••' : rawValue,
      masked: sensitive,
    };
  });
}

/**
 * Demultiplexador stateful para streams binários do Docker Engine
 * (cabeçalho 8 bytes: [streamType, 0,0,0, lenBE32]), suportando fragmentação de chunks TCP/socket
 * e fallback automático para containers com TTY=true.
 */
export class DockerLogDemuxer {
  private mode: 'unknown' | 'multiplexed' | 'raw' = 'unknown';
  private pending: Buffer = Buffer.alloc(0);
  private remainingPayload = 0;
  private readonly decoder = new StringDecoder('utf8');

  push(chunk: Buffer): string {
    if (chunk.length === 0) return '';

    if (this.mode === 'raw') {
      return this.decoder.write(chunk);
    }

    let data = this.pending.length > 0 ? Buffer.concat([this.pending, chunk]) : chunk;
    this.pending = Buffer.alloc(0);

    if (this.mode === 'unknown') {
      if (data.length < 8) {
        this.pending = data;
        return '';
      }
      const firstType = data[0];
      const looksMultiplexed =
        (firstType === 0 || firstType === 1 || firstType === 2) &&
        data[1] === 0 &&
        data[2] === 0 &&
        data[3] === 0;
      this.mode = looksMultiplexed ? 'multiplexed' : 'raw';
      if (this.mode === 'raw') {
        return this.decoder.write(data);
      }
    }

    const parts: string[] = [];
    let offset = 0;

    while (offset < data.length) {
      if (this.remainingPayload > 0) {
        const take = Math.min(this.remainingPayload, data.length - offset);
        parts.push(this.decoder.write(data.subarray(offset, offset + take)));
        offset += take;
        this.remainingPayload -= take;
        continue;
      }

      if (data.length - offset < 8) {
        this.pending = Buffer.from(data.subarray(offset));
        break;
      }

      this.remainingPayload = data.readUInt32BE(offset + 4);
      offset += 8;
    }

    return parts.join('');
  }

  flush(): string {
    const out: string[] = [];
    if (this.mode === 'unknown' && this.pending.length > 0) {
      out.push(this.decoder.write(this.pending));
      this.pending = Buffer.alloc(0);
    }
    const tail = this.decoder.end();
    if (tail) out.push(tail);
    return out.join('');
  }
}

/**
 * Demultiplexa um único buffer de log do Docker Engine (compatibilidade para testes/chamadas pontuais).
 */
export function demuxDockerLogChunk(buf: Buffer): string {
  const demuxer = new DockerLogDemuxer();
  return demuxer.push(buf) + demuxer.flush();
}
