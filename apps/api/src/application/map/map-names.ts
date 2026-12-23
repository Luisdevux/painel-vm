const ENV_SUFFIX = /-(prod|production|qa|dev|hml|homolog|staging|stg|test)$/;

const TOKENS: Record<string, string> = {
  api: 'API',
  db: 'DB',
  ui: 'UI',
  qa: 'QA',
  s3: 'S3',
  dns: 'DNS',
  coredns: 'CoreDNS',
  gitlab: 'GitLab',
  github: 'GitHub',
};

const ENGINES: Array<{
  image: RegExp;
  name: string;
  verb: string;
  does: string;
  protocol: string;
  ifStops: string;
}> = [
  {
    image: /^(postgres|postgresql|postgis|timescaledb|pgvector)$/,
    name: 'Postgres',
    verb: 'lê e grava',
    does: 'Lê e grava os dados neste banco.',
    protocol: 'Postgres',
    ifStops: 'Quem usa o banco deixa de funcionar',
  },
  {
    image: /^(mongo|mongodb)$/,
    name: 'MongoDB',
    verb: 'lê e grava',
    does: 'Lê e grava os dados neste banco.',
    protocol: 'MongoDB',
    ifStops: 'Quem usa o banco deixa de funcionar',
  },
  {
    image: /^(mysql|mariadb)$/,
    name: 'MySQL',
    verb: 'lê e grava',
    does: 'Lê e grava os dados neste banco.',
    protocol: 'MySQL',
    ifStops: 'Quem usa o banco deixa de funcionar',
  },
  {
    image: /^(redis|valkey|keydb|memcached)$/,
    name: 'Redis',
    verb: 'usa',
    does: 'Guarda respostas rápidas e filas de tarefas.',
    protocol: 'Redis',
    ifStops: 'Fica lento, e as tarefas em fila param',
  },
  {
    image: /^influxdb$/,
    name: 'InfluxDB',
    verb: 'mede',
    does: 'Grava e consulta medições ao longo do tempo.',
    protocol: 'HTTP interno',
    ifStops: 'Histórico e gráficos ficam vazios',
  },
  {
    image: /mosquitto$/,
    name: 'Mosquitto',
    verb: 'troca mensagens',
    does: 'Envia e recebe mensagens por aqui.',
    protocol: 'MQTT',
    ifStops: 'Mensagens novas não chegam',
  },
  {
    image: /^(rabbitmq|nats|kafka)$/,
    name: 'Fila',
    verb: 'troca mensagens',
    does: 'Envia e recebe mensagens por aqui.',
    protocol: 'Fila',
    ifStops: 'Mensagens novas não chegam',
  },
  {
    image: /^(garage|minio)$/,
    name: 'Garage',
    verb: 'guarda arquivos',
    does: 'Guarda e busca arquivos neste servidor.',
    protocol: 'API S3',
    ifStops: 'Arquivos não abrem nem sobem',
  },
];

export const imageBase = (image: string) =>
  image.split('@')[0]!.split('/').pop()!.split(':')[0]!.toLowerCase();

export const findEngine = (images: string[]) =>
  ENGINES.find((engine) => images.some((image) => engine.image.test(imageBase(image))));

export function splitNamespace(namespace: string): { project: string; env: string | null } {
  const env = ENV_SUFFIX.exec(namespace)?.[1] ?? null;
  return { project: env ? namespace.slice(0, -env.length - 1) : namespace, env };
}

export const toTitle = (slug: string) =>
  slug
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => TOKENS[word] ?? word[0]!.toUpperCase() + word.slice(1))
    .join(' ');

export function workloadTitle(name: string, project: string, images: string[]): string {
  const engine = findEngine(images);
  if (engine) return engine.name;
  return toTitle(name.startsWith(`${project}-`) ? name.slice(project.length + 1) : name);
}

export const isRunnerImage = (image: string) =>
  /(^|-)(gitlab|github|actions)-runner$/.test(imageBase(image));
