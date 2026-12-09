import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Braces,
  Copy,
  Key,
  Play,
  RefreshCw,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DatabaseInspect, DatabaseQueryResult } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { formatBytes } from '@/core/utils/format';
import { databasesApi } from '../api/databases.api';

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function DatabaseExplorerPanel({ inspect }: { inspect: DatabaseInspect }) {
  const { instance, databases } = inspect;
  const defaultDb =
    databases[0]?.name ??
    (instance.engine === 'postgres' ? 'postgres' : instance.engine === 'redis' ? 'db0' : 'admin');

  const [selectedDb, setSelectedDb] = useState(defaultDb);
  const [redisPattern, setRedisPattern] = useState('*');
  const [redisCursor, setRedisCursor] = useState('0');

  // Query state
  const [sql, setSql] = useState('');
  const [mongoCollection, setMongoCollection] = useState('');
  const [mongoFilter, setMongoFilter] = useState('{}');
  const [mongoSort, setMongoSort] = useState('{"_id": -1}');
  const [redisKey, setRedisKey] = useState('');
  const [limit, setLimit] = useState('50');
  const [viewMode, setViewMode] = useState<'table' | 'json'>('table');
  const [result, setResult] = useState<DatabaseQueryResult | null>(null);

  useEffect(() => {
    setSelectedDb(defaultDb);
    setResult(null);
    setSql('');
    setMongoCollection('');
    setRedisKey('');
    setRedisCursor('0');
  }, [instance.id, defaultDb]);

  const schemaQuery = useQuery({
    queryKey: ['databases', 'schema', instance.id, selectedDb, redisPattern, redisCursor] as const,
    queryFn: () =>
      databasesApi.browseSchema(instance.id, {
        db: selectedDb,
        pattern: instance.engine === 'redis' ? redisPattern : undefined,
        cursor: instance.engine === 'redis' ? redisCursor : undefined,
      }),
    retry: false,
  });

  const queryMutation = useMutation({
    mutationFn: () =>
      databasesApi.runReadOnlyQuery(instance.id, {
        database: selectedDb,
        sql: instance.engine === 'postgres' ? sql : undefined,
        collection: instance.engine === 'mongodb' ? mongoCollection : undefined,
        filterJson: instance.engine === 'mongodb' ? mongoFilter : undefined,
        sortJson: instance.engine === 'mongodb' ? mongoSort : undefined,
        redisKey: instance.engine === 'redis' ? redisKey : undefined,
        limit: Math.min(200, Math.max(1, Number(limit) || 50)),
        skip: 0,
      }),
    onSuccess: (res) => {
      setResult(res);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar consulta read-only.');
    },
  });

  const runDirect = (override: Partial<{ sql: string; collection: string; redisKey: string }>) => {
    const nextSql = override.sql ?? sql;
    const nextCol = override.collection ?? mongoCollection;
    const nextKey = override.redisKey ?? redisKey;
    if (override.sql !== undefined) setSql(override.sql);
    if (override.collection !== undefined) setMongoCollection(override.collection);
    if (override.redisKey !== undefined) setRedisKey(override.redisKey);

    databasesApi
      .runReadOnlyQuery(instance.id, {
        database: selectedDb,
        sql: instance.engine === 'postgres' ? nextSql : undefined,
        collection: instance.engine === 'mongodb' ? nextCol : undefined,
        filterJson: instance.engine === 'mongodb' ? mongoFilter : undefined,
        sortJson: instance.engine === 'mongodb' ? mongoSort : undefined,
        redisKey: instance.engine === 'redis' ? nextKey : undefined,
        limit: Math.min(200, Math.max(1, Number(limit) || 50)),
        skip: 0,
      })
      .then((res) => setResult(res))
      .catch((err) =>
        toast.error(err instanceof ApiClientError ? err.message : 'Erro ao consultar dados.'),
      );
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    queryMutation.mutate();
  };

  const copyJson = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(result.redisMeta ? result.redisMeta : result.rows, null, 2),
      );
      toast.success('Resultado JSON copiado!');
    } catch {
      toast.error('Não foi possível copiar.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-300">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          Modo Somente Leitura (Read-Only · timeout 5s · máx. 200 registros · exige PIN)
        </span>
        <div className="flex items-center gap-2">
          <label htmlFor="db-exp-select" className="text-[11px] text-muted-foreground">
            Banco:
          </label>
          <select
            id="db-exp-select"
            value={selectedDb}
            onChange={(e) => {
              setSelectedDb(e.target.value);
              setRedisCursor('0');
            }}
            className="h-7 rounded-md border border-input bg-background px-2 font-mono text-xs"
          >
            {(databases.length > 0 ? databases : [{ name: defaultDb }]).map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={schemaQuery.isFetching}
            onClick={() => void schemaQuery.refetch()}
          >
            <RefreshCw className={`h-3 w-3 ${schemaQuery.isFetching ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Catálogo de tabelas / coleções / chaves */}
      <div className="space-y-2 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted-foreground">
            {instance.engine === 'postgres'
              ? 'Tabelas / Views'
              : instance.engine === 'mongodb'
                ? 'Coleções'
                : 'Chaves (SCAN não-bloqueante)'}{' '}
            ({schemaQuery.data?.entities.length ?? 0})
          </span>
          {instance.engine === 'redis' && (
            <div className="flex items-center gap-1.5">
              <Input
                value={redisPattern}
                onChange={(e) => {
                  setRedisPattern(e.target.value);
                  setRedisCursor('0');
                }}
                placeholder="Padrão (ex: session:*)"
                className="h-7 w-40 font-mono text-xs"
              />
              {schemaQuery.data?.nextCursor && schemaQuery.data.nextCursor !== '0' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => setRedisCursor(schemaQuery.data!.nextCursor!)}
                >
                  Próximo cursor →
                </Button>
              )}
            </div>
          )}
        </div>

        {schemaQuery.isError ? (
          <QueryErrorCard
            error={schemaQuery.error}
            title="Não foi possível listar o esquema (PIN necessário)"
            onRetry={() => void schemaQuery.refetch()}
            isRetrying={schemaQuery.isFetching}
          />
        ) : schemaQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !schemaQuery.data?.entities.length ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            Nenhum item encontrado em <code className="font-mono">{selectedDb}</code>.
          </p>
        ) : (
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-auto">
            {schemaQuery.data.entities.map((ent) => {
              const fullPgName =
                ent.schema && ent.schema !== 'public'
                  ? `"${ent.schema}"."${ent.name}"`
                  : `"${ent.name}"`;
              const active =
                (instance.engine === 'mongodb' && mongoCollection === ent.name) ||
                (instance.engine === 'redis' && redisKey === ent.name);
              return (
                <button
                  key={`${ent.schema ?? ''}.${ent.name}`}
                  type="button"
                  onClick={() => {
                    if (instance.engine === 'postgres') {
                      runDirect({ sql: `SELECT * FROM ${fullPgName} LIMIT ${Number(limit) || 50}` });
                    } else if (instance.engine === 'mongodb') {
                      runDirect({ collection: ent.name });
                    } else {
                      runDirect({ redisKey: ent.name });
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors hover:border-primary/60 hover:bg-muted/60 ${
                    active ? 'border-primary bg-primary/10 text-primary' : 'bg-background'
                  }`}
                >
                  {ent.kind === 'key' ? (
                    <Key className="h-3 w-3 shrink-0 text-amber-500" />
                  ) : (
                    <Table2 className="h-3 w-3 shrink-0 text-sky-500" />
                  )}
                  <span className="max-w-[220px] truncate">
                    {ent.schema && ent.schema !== 'public' ? `${ent.schema}.${ent.name}` : ent.name}
                  </span>
                  {ent.rowOrDocCount != null && (
                    <span className="text-[10px] text-muted-foreground">({ent.rowOrDocCount})</span>
                  )}
                  {ent.keyType && (
                    <span className="rounded bg-muted px-1 text-[9px] uppercase text-muted-foreground">
                      {ent.keyType}
                    </span>
                  )}
                  {ent.sizeBytes != null && ent.sizeBytes > 0 && (
                    <span className="text-[10px] text-muted-foreground">
                      {formatBytes(ent.sizeBytes)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Formulário de consulta por engine */}
      <form onSubmit={handleSubmit} className="space-y-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
        {instance.engine === 'postgres' && (
          <div className="space-y-1.5">
            <label htmlFor="pg-sql-input" className="text-[11px] font-medium text-muted-foreground">
              Consulta SQL (SELECT / WITH / EXPLAIN / SHOW)
            </label>
            <textarea
              id="pg-sql-input"
              rows={3}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  queryMutation.mutate();
                }
              }}
              placeholder='SELECT * FROM "users" LIMIT 50'
              className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
        )}

        {instance.engine === 'mongodb' && (
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="mongo-col" className="text-[11px] font-medium text-muted-foreground">
                Coleção
              </label>
              <Input
                id="mongo-col"
                value={mongoCollection}
                onChange={(e) => setMongoCollection(e.target.value)}
                placeholder="Ex: users"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="mongo-filter" className="text-[11px] font-medium text-muted-foreground">
                Filtro JSON
              </label>
              <Input
                id="mongo-filter"
                value={mongoFilter}
                onChange={(e) => setMongoFilter(e.target.value)}
                placeholder='{"ativo": true}'
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="mongo-sort" className="text-[11px] font-medium text-muted-foreground">
                Ordenação JSON
              </label>
              <Input
                id="mongo-sort"
                value={mongoSort}
                onChange={(e) => setMongoSort(e.target.value)}
                placeholder='{"_id": -1}'
                className="font-mono text-xs"
              />
            </div>
          </div>
        )}

        {instance.engine === 'redis' && (
          <div className="space-y-1">
            <label htmlFor="redis-key" className="text-[11px] font-medium text-muted-foreground">
              Chave Redis para inspecionar (GET / HGETALL / LRANGE / SMEMBERS / ZRANGE)
            </label>
            <Input
              id="redis-key"
              value={redisKey}
              onChange={(e) => setRedisKey(e.target.value)}
              placeholder="Clique em uma chave acima ou digite o nome exato"
              className="font-mono text-xs"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="db-limit" className="text-[11px] text-muted-foreground">
              Limite:
            </label>
            <Input
              id="db-limit"
              type="number"
              min={1}
              max={200}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="h-8 w-20 font-mono text-xs"
            />
          </div>
          <Button type="submit" size="sm" disabled={queryMutation.isPending}>
            <Play className="h-3.5 w-3.5" />
            {queryMutation.isPending ? 'Consultando...' : 'Executar Read-Only (PIN)'}
          </Button>
        </div>
      </form>

      {/* Resultado */}
      {result && (
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <Badge variant="outline">{result.rowCount} registro(s)</Badge>
              <Badge variant="secondary">{result.durationMs} ms</Badge>
              {result.truncated && <Badge variant="warning">Truncado ao limite</Badge>}
              {result.redisMeta && (
                <>
                  <Badge variant="outline">tipo: {result.redisMeta.type}</Badge>
                  <Badge variant="outline">
                    TTL:{' '}
                    {result.redisMeta.ttlSeconds === -1
                      ? 'sem expiração'
                      : result.redisMeta.ttlSeconds === -2
                        ? 'não existe'
                        : `${result.redisMeta.ttlSeconds}s`}
                  </Badge>
                </>
              )}
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={viewMode === 'table' ? 'default' : 'outline'}
                className="h-7 px-2 text-xs"
                onClick={() => setViewMode('table')}
              >
                <Table2 className="h-3 w-3" /> Tabela
              </Button>
              <Button
                size="sm"
                variant={viewMode === 'json' ? 'default' : 'outline'}
                className="h-7 px-2 text-xs"
                onClick={() => setViewMode('json')}
              >
                <Braces className="h-3 w-3" /> JSON
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void copyJson()}
              >
                <Copy className="h-3 w-3" /> Copiar
              </Button>
            </div>
          </div>

          {viewMode === 'json' || result.columns.length === 0 ? (
            <pre className="max-h-96 overflow-auto rounded-lg border bg-zinc-950 p-3 font-mono text-[11px] text-emerald-300">
              {JSON.stringify(result.redisMeta ? result.redisMeta : result.rows, null, 2)}
            </pre>
          ) : (
            <div className="max-h-96 overflow-auto rounded-lg border">
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                  <tr className="border-b">
                    {result.columns.map((col) => (
                      <th key={col} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {result.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-muted/30">
                      {result.columns.map((col) => {
                        const text = formatCell(row[col]);
                        return (
                          <td
                            key={col}
                            title={text}
                            className="max-w-[260px] truncate px-2.5 py-1.5"
                          >
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
