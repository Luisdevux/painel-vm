/** Endereço citado na configuração de um serviço. */
export interface HostReference {
  host: string;
  port: number | null;
  /** Sem URL em volta: só vale se a porta bater com a do Service. */
  needsPortMatch: boolean;
}

const HOST = '[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?';
const HOST_KEY = /HOST|URL|URI|ENDPOINT|SERVER|ADDR|BROKER|UPSTREAM|SERVICE/i;
const BACKEND_KEY = /API|BACKEND|ENDPOINT|S3|GARAGE|MINIO|SERVICE|SERVER/i;
const VISITOR_KEY = /CORS|ORIGIN|CALLBACK|REDIRECT/i;

const DATA_IMAGE =
  /^(postgres|postgresql|postgis|timescaledb|pgvector|mysql|mariadb|mongo|mongodb|redis|valkey|keydb|memcached|influxdb|mosquitto|eclipse-mosquitto|rabbitmq|nats|kafka|elasticsearch|opensearch|minio|garage|clickhouse-server|cassandra|etcd)$/;

/** Bancos, caches e filas: recebem o secret do app inteiro, mas não dependem dele. */
export function isDataServiceImage(image: string): boolean {
  const base = image.split('@')[0]!.split('/').pop()!.split(':')[0]!;
  return DATA_IMAGE.test(base.toLowerCase());
}

/** Endereço público só indica dependência quando a variável fala de API ou armazenamento. */
export function keyPointsToBackend(key: string): boolean {
  return BACKEND_KEY.test(key) && !VISITOR_KEY.test(key);
}

function parseHostPort(raw: string): { host: string; port: number | null } | null {
  const match = new RegExp(`^(${HOST})(?::(\\d{1,5}))?$`, 'i').exec(raw.trim());
  if (!match) return null;
  return { host: match[1]!.toLowerCase(), port: match[2] ? Number(match[2]) : null };
}

/** Extrai endereços citados num valor sem guardar nem expor credenciais. */
export function extractHosts(key: string, value: string): HostReference[] {
  const found: HostReference[] = [];
  const add = (parsed: { host: string; port: number | null } | null, needsPortMatch: boolean) => {
    if (parsed) found.push({ ...parsed, needsPortMatch });
  };

  const rest = value.replace(/[a-z][a-z0-9+.-]*:\/\/([^\s"'<>/?#]+)/gi, (_all, authority: string) => {
    for (const part of authority.slice(authority.lastIndexOf('@') + 1).split(',')) {
      add(parseHostPort(part), false);
    }
    return ' ';
  });

  for (const m of rest.matchAll(new RegExp(`@(${HOST}(?::\\d{1,5})?)`, 'gi'))) {
    add(parseHostPort(m[1]!), false);
  }

  for (const m of rest.matchAll(new RegExp(`(?<![\\w.@:-])(${HOST})(?::|\\s+)(\\d{2,5})(?![\\w.])`, 'gi'))) {
    add(parseHostPort(`${m[1]}:${m[2]}`), true);
  }

  for (const line of rest.split('\n')) {
    const pair = /^\s*"?([\w.-]+)"?\s*[:=]\s*"?([^",]+?)"?,?\s*$/.exec(line);
    const [lineKey, lineValue] = pair ? [pair[1]!, pair[2]!] : [key, line];
    const parsed = parseHostPort(lineValue);
    if (parsed && parsed.port === null && (HOST_KEY.test(lineKey) || parsed.host.includes('.svc'))) {
      add(parsed, false);
    }
  }
  return found;
}
