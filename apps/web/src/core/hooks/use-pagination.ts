import { useCallback, useEffect, useMemo, useState } from 'react';

export interface UsePaginationOptions {
  defaultPageSize?: number;
  resetKey?: string | number | boolean;
}

export interface PaginationSlice<T> {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  pageItems: T[];
}

export interface UsePaginationResult<T> extends PaginationSlice<T> {
  setPage: (next: number) => void;
  setPageSize: (next: number) => void;
}

export function paginateSlice<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): PaginationSlice<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const clampedPage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const startIndex = total === 0 ? 0 : (clampedPage - 1) * safePageSize;
  const endIndex = Math.min(total, startIndex + safePageSize);
  return {
    page: clampedPage,
    pageSize: safePageSize,
    total,
    totalPages,
    startIndex,
    endIndex,
    pageItems: items.slice(startIndex, endIndex),
  };
}

export function usePagination<T>(
  items: readonly T[],
  options: UsePaginationOptions = {},
): UsePaginationResult<T> {
  const { defaultPageSize = 25, resetKey } = options;
  const [page, setPageState] = useState(1);
  const [pageSize, setPageSizeState] = useState(Math.max(1, Math.floor(defaultPageSize)));

  useEffect(() => {
    setPageState(1);
  }, [resetKey]);

  const totalPages = Math.max(1, Math.ceil(items.length / Math.max(1, pageSize)));

  useEffect(() => {
    if (page > totalPages) {
      setPageState(totalPages);
    }
  }, [page, totalPages]);

  const setPage = useCallback(
    (next: number) => {
      setPageState(Math.min(Math.max(1, Math.floor(next)), totalPages));
    },
    [totalPages],
  );

  const setPageSize = useCallback((next: number) => {
    const safe = Math.max(1, Math.floor(next));
    setPageSizeState(safe);
    setPageState(1);
  }, []);

  return useMemo(() => {
    const sliced = paginateSlice(items, page, pageSize);
    return {
      ...sliced,
      setPage,
      setPageSize,
    };
  }, [items, page, pageSize, setPage, setPageSize]);
}
