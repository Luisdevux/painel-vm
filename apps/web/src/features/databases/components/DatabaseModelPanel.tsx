import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Key, Link2 } from 'lucide-react';
import type { DatabaseInspect } from '@vmcontrol/shared';
import { SearchInput } from '@/components/shared/SearchInput';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { databasesApi } from '../api/databases.api';
import { ModelCanvas } from './ModelCanvas';

/** Com muitas tabelas, começa só com as chaves para caber na tela. */
const MANY_TABLES = 15;
const INTERNAL = new Set(['postgres', 'admin', 'local', 'config']);

/** Modelo ER do banco: tabelas/coleções, colunas, chaves e ligações. */
export default function DatabaseModelPanel({ inspect }: { inspect: DatabaseInspect }) {
  const { instance, databases } = inspect;
  const names = databases.map((d) => d.name);
  const [database, setDatabase] = useState(names.find((n) => !INTERNAL.has(n)) ?? names[0] ?? 'postgres');
  const [search, setSearch] = useState('');
  const [keysChoice, setKeysChoice] = useState<boolean | null>(null);

  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    if (!isFull) return;
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setIsFull(false);
    document.addEventListener('keydown', close);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', close);
      document.body.style.overflow = '';
    };
  }, [isFull]);

  const query = useQuery({
    queryKey: queryKeys.databases.model(instance.id, database),
    queryFn: () => databasesApi.describeModel(instance.id, database),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const model = query.data;
  const onlyKeys = keysChoice ?? (model ? model.tables.length > MANY_TABLES : false);
  const isMongo = instance.engine === 'mongodb';

  return (
    <div className={cn('flex flex-col gap-4', isFull && 'fixed inset-0 z-50 bg-background p-4')}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-xs text-muted-foreground">
        {names.length > 1 && (
          <label className="flex items-center gap-2">
            Banco
            <Select value={database} onChange={(e) => setDatabase(e.target.value)} className="h-8 text-xs">
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <SearchInput
          value={search}
          onChange={(val) => setSearch(val)}
          placeholder={isMongo ? 'Achar coleção ou campo' : 'Achar tabela ou coluna'}
          aria-label={isMongo ? 'Achar coleção ou campo' : 'Achar tabela ou coluna'}
          className="h-8 w-52 text-xs"
        />
        <label className="flex cursor-pointer items-center gap-2">
          <Switch checked={onlyKeys} onCheckedChange={setKeysChoice} />
          Só as chaves
        </label>
        <span className="flex items-center gap-1.5">
          <Key aria-hidden="true" className="h-3 w-3 text-amber-600 dark:text-amber-400" /> Chave primária
        </span>
        <span className="flex items-center gap-1.5">
          <Link2 aria-hidden="true" className="h-3 w-3 text-sky-600 dark:text-sky-400" /> Chave estrangeira
        </span>
      </div>

      {query.isError ? (
        <QueryErrorCard
          error={query.error}
          title="Não foi possível ler o modelo (precisa do PIN)"
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      ) : !model ? (
        <Skeleton className="h-96 w-full" />
      ) : model.tables.length === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          {isMongo ? 'Nenhuma coleção' : 'Nenhuma tabela'} em {database}.
        </p>
      ) : (
        <>
          <ModelCanvas
            model={model}
            onlyKeys={onlyKeys}
            search={search}
            isFull={isFull}
            onToggleFull={() => setIsFull(!isFull)}
          />
          {isMongo && (
            <p className="text-xs text-muted-foreground">
              O MongoDB não declara campos nem ligações. Os campos vêm de uma amostra, e as ligações, dos ids que existem
              na outra coleção.
            </p>
          )}
          {model.isTruncated && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Banco grande: aparecem só as primeiras {model.tables.length} tabelas.
            </p>
          )}
        </>
      )}
    </div>
  );
}
