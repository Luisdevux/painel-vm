import crypto from 'node:crypto';
import { OCI_FINGERPRINT_RE, OCI_OCID_RE, OCI_REGION_RE } from '@vmcontrol/shared';
import { AppError, ValidationError } from '../../domain/errors/app-error.js';

const ALLOWED_OCI_HOST_RE = /^[a-z0-9-]+\.[a-z]{2}-[a-z0-9-]+-\d+\.(?:oci\.)?oraclecloud\.com$/;
const USER_AGENT = 'vmcontrol-panel/2.0 (oci-finops)';

export interface OciCredentials {
  tenancyOcid: string;
  userOcid: string;
  fingerprint: string;
  region: string;
  privateKeyPem: string;
}

export interface SignedOciHeaders {
  date: string;
  host: string;
  authorization: string;
  'x-content-sha256'?: string;
  'content-type'?: string;
  'content-length'?: string;
}

export class OciApiError extends AppError {
  readonly ociCode: string | null;

  constructor(statusCode: number, ociCode: string | null, message: string) {
    super(statusCode >= 400 && statusCode < 600 ? statusCode : 502, 'COMMAND_FAILED', message);
    this.ociCode = ociCode;
  }
}

/**
 * Calcula o fingerprint oficial de API Key da Oracle Cloud:
 * MD5 em hex separado por ":" da chave pública em formato SubjectPublicKeyInfo DER.
 */
export function computeOciKeyFingerprint(pemKey: string): string {
  try {
    const pubKey = crypto.createPublicKey(pemKey);
    const der = pubKey.export({ type: 'spki', format: 'der' });
    const md5 = crypto.createHash('md5').update(der).digest('hex');
    return md5.match(/.{2}/g)?.join(':') ?? md5;
  } catch {
    throw new ValidationError(
      'Chave privada RSA inválida. Forneça uma chave PEM válida (sem senha/passphrase).',
    );
  }
}

/**
 * Gera um par de chaves RSA-2048 compatível com OCI API Keys.
 */
export function generateOciRsaKeypair(): {
  publicKeyPem: string;
  privateKeyPem: string;
  fingerprint: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const fingerprint = computeOciKeyFingerprint(publicKey);
  return {
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    fingerprint,
  };
}

export function assertValidOciHost(host: string): string {
  const clean = host.trim().toLowerCase();
  if (!ALLOWED_OCI_HOST_RE.test(clean)) {
    throw new ValidationError(`Host OCI não permitido: ${host}`);
  }
  return clean;
}

export function validateOciCredentials(creds: OciCredentials): void {
  if (!OCI_OCID_RE.test(creds.tenancyOcid)) {
    throw new ValidationError('Tenancy OCID inválido.');
  }
  if (!OCI_OCID_RE.test(creds.userOcid)) {
    throw new ValidationError('User OCID inválido.');
  }
  if (!OCI_FINGERPRINT_RE.test(creds.fingerprint)) {
    throw new ValidationError('Fingerprint da chave API OCI inválido.');
  }
  if (!OCI_REGION_RE.test(creds.region)) {
    throw new ValidationError('Região OCI inválida.');
  }
  // Valida que a chave privada é carregável
  try {
    crypto.createPrivateKey(creds.privateKeyPem);
  } catch {
    throw new ValidationError('Chave privada PEM inválida ou protegida por passphrase.');
  }
}

/**
 * Assina uma requisição HTTP segundo a especificação OCI Request Signing v1 (`rsa-sha256`).
 */
export function signOciRequest(params: {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  host: string;
  pathWithQuery: string;
  body?: string;
  credentials: OciCredentials;
  now?: Date;
}): SignedOciHeaders {
  const methodLower = params.method.toLowerCase();
  const host = assertValidOciHost(params.host);
  const dateStr = (params.now ?? new Date()).toUTCString();
  const keyId = `${params.credentials.tenancyOcid}/${params.credentials.userOcid}/${params.credentials.fingerprint.toLowerCase()}`;

  const headerPairs: Array<[string, string]> = [
    ['date', dateStr],
    ['(request-target)', `${methodLower} ${params.pathWithQuery}`],
    ['host', host],
  ];

  const headersOut: SignedOciHeaders = {
    date: dateStr,
    host,
    authorization: '',
  };

  if (params.method === 'POST' || params.method === 'PUT') {
    const bodyText = params.body ?? '';
    const bodyBuf = Buffer.from(bodyText, 'utf8');
    const sha256 = crypto.createHash('sha256').update(bodyBuf).digest('base64');
    const contentType = 'application/json';
    const contentLength = String(bodyBuf.length);

    headerPairs.push(['x-content-sha256', sha256]);
    headerPairs.push(['content-type', contentType]);
    headerPairs.push(['content-length', contentLength]);

    headersOut['x-content-sha256'] = sha256;
    headersOut['content-type'] = contentType;
    headersOut['content-length'] = contentLength;
  }

  const signingString = headerPairs.map(([k, v]) => `${k}: ${v}`).join('\n');
  const signedHeadersList = headerPairs.map(([k]) => k).join(' ');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingString, 'utf8');
  signer.end();
  const signature = signer.sign(params.credentials.privateKeyPem, 'base64');

  headersOut.authorization = `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",headers="${signedHeadersList}",signature="${signature}"`;
  return headersOut;
}

export class OciRestClient {
  constructor(private readonly credentials: OciCredentials) {
    validateOciCredentials(credentials);
  }

  get region(): string {
    return this.credentials.region;
  }

  get tenancyOcid(): string {
    return this.credentials.tenancyOcid;
  }

  async requestWithMeta<T>(params: {
    host: string;
    pathWithQuery: string;
    method?: 'GET' | 'POST';
    body?: unknown;
    timeoutMs?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
  }): Promise<{ data: T; nextPage: string | null }> {
    const method = params.method ?? 'GET';
    const host = assertValidOciHost(params.host);
    const bodyStr = params.body !== undefined ? JSON.stringify(params.body) : undefined;
    const url = `https://${host}${params.pathWithQuery}`;
    const maxRetries = params.maxRetries ?? 2;
    const retryBaseDelayMs = params.retryBaseDelayMs ?? 1_100;

    let res!: Response;
    let text = '';

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const signed = signOciRequest({
        method,
        host,
        pathWithQuery: params.pathWithQuery,
        body: bodyStr,
        credentials: this.credentials,
      });

      // Importante: `host` e `content-length` entram na string de assinatura OCI v1,
      // mas são cabeçalhos auto-gerenciados pelo Fetch API/undici. Enviar `content-length`
      // manualmente junto com `body` causa duplicação e erro UND_ERR_INVALID_ARG no undici v7
      // (ativado no processo pelo @kubernetes/client-node).
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        date: signed.date,
        Authorization: signed.authorization,
      };
      if (signed['x-content-sha256']) headers['x-content-sha256'] = signed['x-content-sha256'];
      if (signed['content-type']) headers['content-type'] = signed['content-type'];

      try {
        res = await fetch(url, {
          method,
          headers,
          body: method === 'POST' ? (bodyStr ?? '') : undefined,
          signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
        });
        text = await res.text();
      } catch (err) {
        const cause =
          err instanceof Error && 'cause' in err
            ? (err.cause as { code?: string; message?: string } | undefined)
            : undefined;
        const baseMsg = err instanceof Error ? err.message : 'timeout';
        const extra = [
          cause?.code,
          cause?.message && cause.message !== baseMsg ? cause.message : null,
        ]
          .filter(Boolean)
          .join(': ');
        throw new OciApiError(
          502,
          'NETWORK_ERROR',
          `Falha de conexão com a Oracle Cloud (${host}): ${extra ? `${baseMsg} (${extra})` : baseMsg}`,
        );
      }

      if (res.status === 429 && attempt < maxRetries) {
        const retryAfterSec = Number(res.headers.get('retry-after') ?? '');
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1_000, 5_000)
            : retryBaseDelayMs * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      break;
    }

    if (!res.ok) {
      let ociCode: string | null = null;
      let ociMsg = text.slice(0, 300);
      try {
        const parsed = JSON.parse(text) as { code?: string; message?: string };
        ociCode = parsed.code ?? null;
        ociMsg = parsed.message ?? ociMsg;
      } catch {
        // corpo não JSON
      }
      if (res.status === 401) {
        throw new OciApiError(
          401,
          ociCode,
          `Autenticação rejeitada pela Oracle Cloud (401): verifique se a chave pública foi adicionada ao usuário e se o fingerprint/OCIDs conferem. Detalhe: ${ociMsg}`,
        );
      }
      if (res.status === 404) {
        throw new OciApiError(
          404,
          ociCode,
          `Recurso não encontrado ou sem permissão IAM na OCI (404): ${ociMsg}`,
        );
      }
      throw new OciApiError(res.status, ociCode, `Oracle Cloud API HTTP ${res.status}: ${ociMsg}`);
    }

    const nextPage = res.headers.get('opc-next-page')?.trim() || null;
    if (!text.trim()) return { data: {} as T, nextPage };
    try {
      return { data: JSON.parse(text) as T, nextPage };
    } catch {
      throw new OciApiError(
        502,
        'INVALID_JSON',
        `Resposta não-JSON recebida da Oracle Cloud (${host}): ${text.slice(0, 120)}`,
      );
    }
  }

  async request<T>(params: {
    host: string;
    pathWithQuery: string;
    method?: 'GET' | 'POST';
    body?: unknown;
    timeoutMs?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
  }): Promise<T> {
    const { data } = await this.requestWithMeta<T>(params);
    return data;
  }
}
