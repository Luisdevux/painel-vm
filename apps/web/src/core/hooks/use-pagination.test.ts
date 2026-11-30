import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { paginateSlice } from './use-pagination';

describe('paginateSlice & pagination UI', () => {
  const sample = Array.from({ length: 63 }, (_, i) => `item-${i + 1}`);

  it('divide corretamente os itens em páginas', () => {
    const p1 = paginateSlice(sample, 1, 25);
    expect(p1.page).toBe(1);
    expect(p1.total).toBe(63);
    expect(p1.totalPages).toBe(3);
    expect(p1.startIndex).toBe(0);
    expect(p1.endIndex).toBe(25);
    expect(p1.pageItems).toHaveLength(25);
    expect(p1.pageItems[0]).toBe('item-1');

    const p3 = paginateSlice(sample, 3, 25);
    expect(p3.page).toBe(3);
    expect(p3.startIndex).toBe(50);
    expect(p3.endIndex).toBe(63);
    expect(p3.pageItems).toHaveLength(13);
    expect(p3.pageItems[12]).toBe('item-63');
  });

  it('faz clamp da página quando a lista encolhe ou página é inválida', () => {
    const shrunk = paginateSlice(sample.slice(0, 12), 5, 10);
    expect(shrunk.totalPages).toBe(2);
    expect(shrunk.page).toBe(2);
    expect(shrunk.pageItems).toEqual(['item-11', 'item-12']);

    const empty = paginateSlice([], 3, 25);
    expect(empty.total).toBe(0);
    expect(empty.totalPages).toBe(1);
    expect(empty.page).toBe(1);
    expect(empty.pageItems).toEqual([]);

    const belowOne = paginateSlice(sample, -2, 0);
    expect(belowOne.page).toBe(1);
    expect(belowOne.pageSize).toBe(1);
  });

  it('renderiza DataTablePagination com range e seletores acessíveis', () => {
    const html = renderToStaticMarkup(
      createElement(DataTablePagination, {
        page: 2,
        pageSize: 20,
        total: 63,
        onPageChange: () => {},
        onPageSizeChange: () => {},
      }),
    );
    expect(html).toContain('21');
    expect(html).toContain('40');
    expect(html).toContain('63');
    expect(html).toContain('2 / 4');
    expect(html).toContain('Próxima página');
  });

  it('oculta DataTablePagination quando lista está vazia', () => {
    const html = renderToStaticMarkup(
      createElement(DataTablePagination, {
        page: 1,
        pageSize: 25,
        total: 0,
        onPageChange: () => {},
      }),
    );
    expect(html).toBe('');
  });

  it('renderiza QueryErrorCard com alerta acessível e botão de retry', () => {
    const html = renderToStaticMarkup(
      createElement(QueryErrorCard, {
        error: new Error('Falha de conexão'),
        onRetry: () => {},
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Falha de conexão');
    expect(html).toContain('Tentar novamente');
  });
});
