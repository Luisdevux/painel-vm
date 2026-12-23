import type { DatabaseModel } from '@vmcontrol/shared';

type Model = Pick<DatabaseModel, 'tables' | 'relations'>;

/** Acima disso o desenho não se lê, e a consulta pesa no banco. */
export const MAX_MODEL_TABLES = 150;

/** Tabelas, colunas e chaves, direto do catálogo do PostgreSQL. Uma linha de JSON. */
export const POSTGRES_MODEL_SQL = `
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '10s';
WITH tabelas AS (
  SELECT c.oid, n.nspname AS schema, c.relname AS name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  ORDER BY n.nspname, c.relname
  LIMIT ${MAX_MODEL_TABLES + 1}
)
SELECT json_build_object(
  'tables', (
    SELECT coalesce(json_agg(json_build_object(
      'id', t.schema || '.' || t.name,
      'schema', t.schema,
      'name', t.name,
      'rowCount', (SELECT s.n_live_tup FROM pg_stat_user_tables s WHERE s.relid = t.oid),
      'columns', (
        SELECT coalesce(json_agg(json_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'isNullable', NOT a.attnotnull,
          'isPrimary', EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.conrelid = t.oid AND k.contype = 'p' AND a.attnum = ANY (k.conkey)
          ),
          'isUnique', EXISTS (
            SELECT 1 FROM pg_index i
            WHERE i.indrelid = t.oid AND i.indisunique AND i.indnkeyatts = 1
              AND i.indkey[0] = a.attnum AND i.indpred IS NULL
          )
        ) ORDER BY a.attnum), '[]')
        FROM pg_attribute a
        WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
      )
    ) ORDER BY t.schema, t.name), '[]')
    FROM tabelas t
  ),
  'relations', (
    SELECT coalesce(json_agg(json_build_object(
      'name', k.conname,
      'from', f.schema || '.' || f.name,
      'fromColumns', (
        SELECT json_agg(a.attname ORDER BY x.ord)
        FROM unnest(k.conkey) WITH ORDINALITY x(num, ord)
        JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.num
      ),
      'to', d.schema || '.' || d.name,
      'toColumns', (
        SELECT json_agg(a.attname ORDER BY x.ord)
        FROM unnest(k.confkey) WITH ORDINALITY x(num, ord)
        JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = x.num
      ),
      'isInferred', false
    ) ORDER BY k.conname), '[]')
    FROM pg_constraint k
    JOIN tabelas f ON f.oid = k.conrelid
    JOIN tabelas d ON d.oid = k.confrelid
    WHERE k.contype = 'f' AND k.conparentid = 0
  )
);
ROLLBACK;
`;

/**
 * O MongoDB não declara colunas nem ligações. Os campos saem de uma amostra, e a ligação,
 * de achar em qual coleção existe o id guardado no campo. Só saem nomes e tipos, nunca valores.
 * Vira uma linha só: não use comentário com barras aqui dentro.
 */
export const MONGO_MODEL_SCRIPT = `
  const spec = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  const target = db.getSiblingDB(spec.db);
  const names = target.getCollectionInfos({ type: 'collection' }).map((c) => c.name)
    .filter((n) => !n.startsWith('system.')).sort().slice(0, spec.maxTables + 1);
  const typeOf = (v) => {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) { const inner = typeOf(v[0]); return inner ? 'array<' + inner + '>' : 'array'; }
    if (v instanceof Date) return 'date';
    if (v._bsontype) return /^objectid$/i.test(v._bsontype) ? 'ObjectId' : String(v._bsontype);
    return typeof v === 'boolean' ? 'bool' : typeof v;
  };
  const samples = [];
  const tables = names.map((name) => {
    const coll = target.getCollection(name);
    const docs = coll.aggregate([{ $sample: { size: 60 } }], { maxTimeMS: 5000 }).toArray();
    const unique = new Set(coll.getIndexes().filter((i) => i.unique && Object.keys(i.key).length === 1)
      .map((i) => Object.keys(i.key)[0]));
    const fields = new Map();
    docs.forEach((doc) => Object.keys(doc).forEach((key) => {
      const field = fields.get(key) || { seen: 0, types: new Set(), ids: [] };
      const type = typeOf(doc[key]);
      if (type) { field.seen += 1; field.types.add(type); }
      const value = Array.isArray(doc[key]) ? doc[key][0] : doc[key];
      const base = typeOf(value);
      const canPoint = base === 'ObjectId' || (/id$/i.test(key) && (base === 'string' || base === 'number'));
      if (key !== '_id' && canPoint && field.ids.length < 3) field.ids.push(value);
      fields.set(key, field);
    }));
    if (!fields.has('_id')) fields.set('_id', { seen: docs.length, types: new Set(['ObjectId']), ids: [] });
    const columns = [...fields].map(([key, field]) => {
      if (field.ids.length) samples.push({ name, key, ids: field.ids });
      return {
        name: key,
        type: [...field.types].join(' | ') || 'null',
        isNullable: field.seen < docs.length,
        isPrimary: key === '_id',
        isUnique: key === '_id' || unique.has(key)
      };
    });
    columns.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    return { id: name, schema: null, name, rowCount: coll.estimatedDocumentCount(), columns };
  });
  let budget = 600;
  const relations = [];
  samples.forEach((s) => {
    const hint = s.key.replace(/_?ids?$/i, '').toLowerCase();
    const order = [...names].sort((a, b) =>
      Number(b.toLowerCase().startsWith(hint)) - Number(a.toLowerCase().startsWith(hint)));
    const found = order.find((other) => s.ids.some((id) => {
      if (budget <= 0) return false;
      budget -= 1;
      return target.getCollection(other).findOne({ _id: id }, { _id: 1 }) !== null;
    }));
    if (found) relations.push({
      name: s.name + '.' + s.key, from: s.name, fromColumns: [s.key], to: found, toColumns: ['_id'], isInferred: true
    });
  });
  print(JSON.stringify({ tables, relations }));
`;

/** Lê a linha de JSON que as consultas acima imprimem e corta o que passou do limite. */
export function parseModel(stdout: string): Model & { isTruncated: boolean } {
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('{'));
  if (!line) throw new Error('O banco não devolveu o modelo.');
  const { tables, relations } = JSON.parse(line) as Model;
  const kept = tables.slice(0, MAX_MODEL_TABLES);
  const ids = new Set(kept.map((t) => t.id));
  return {
    tables: kept,
    relations: relations.filter((r) => ids.has(r.from) && ids.has(r.to)),
    isTruncated: tables.length > kept.length,
  };
}
