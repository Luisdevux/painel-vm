import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Key, Link2 } from 'lucide-react';
import { cn } from '@/core/utils/cn';
import {
  HEADER_HEIGHT,
  NODE_WIDTH,
  ROW_HEIGHT,
  shortType,
  tableTitle,
  type ModelColumn,
  type TableNode,
} from '../lib/model-graph';

function KeyMark({ column }: { column: ModelColumn }) {
  if (column.isPrimary && column.isForeign) {
    return <Key role="img" aria-label="Chave primária e estrangeira" className="h-3 w-3 text-sky-600 dark:text-sky-400" />;
  }
  if (column.isPrimary) {
    return <Key role="img" aria-label="Chave primária" className="h-3 w-3 text-amber-600 dark:text-amber-400" />;
  }
  if (column.isForeign) {
    return <Link2 role="img" aria-label="Chave estrangeira" className="h-3 w-3 text-sky-600 dark:text-sky-400" />;
  }
  return null;
}

/** Uma tabela do modelo ER. As linhas das ligações saem da coluna certa. */
export const TableNodeBox = memo(function TableNodeBox({ data, selected }: NodeProps<TableNode>) {
  const { table, columns, hiddenCount, isDim, isFound } = data;
  return (
    <div
      style={{ width: NODE_WIDTH }}
      className={cn(
        'overflow-hidden rounded-md border bg-card text-[13px] shadow-sm transition-opacity',
        (selected || isFound) && 'border-foreground',
        isDim && 'opacity-25',
      )}
    >
      <div style={{ height: HEADER_HEIGHT }} className="flex items-center justify-between gap-3 border-b bg-muted px-2.5">
        <span className="truncate font-mono text-xs font-semibold" title={tableTitle(table.id)}>
          {tableTitle(table.id)}
        </span>
        {table.rowCount !== null && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {table.rowCount.toLocaleString('pt-BR')}
          </span>
        )}
      </div>
      {columns.map((column) => (
        <div key={column.name} style={{ height: ROW_HEIGHT }} className="relative flex items-center gap-2 px-2.5">
          <Handle id={column.name} type="target" position={Position.Left} isConnectable={false} className="!opacity-0" />
          <span className="flex w-3 shrink-0 justify-center">
            <KeyMark column={column} />
          </span>
          <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', column.isPrimary && 'font-semibold')} title={column.name}>
            {column.name}
          </span>
          <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={column.type}>
            {shortType(column.type)}
            {column.isNullable && '?'}
          </span>
          <Handle id={column.name} type="source" position={Position.Right} isConnectable={false} className="!opacity-0" />
        </div>
      ))}
      {hiddenCount > 0 && (
        <div style={{ height: ROW_HEIGHT }} className="flex items-center px-2.5 pl-[30px] text-[11px] text-muted-foreground">
          mais {hiddenCount} {hiddenCount === 1 ? 'coluna' : 'colunas'}
        </div>
      )}
    </div>
  );
});
