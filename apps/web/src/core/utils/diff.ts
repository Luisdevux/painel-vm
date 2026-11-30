export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  lineNum: number;
  oldLineNum: number | null;
  newLineNum: number | null;
  text: string;
}

export interface SideBySideDiffRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

export function computeLcsLineDiff(before: string, after: string): DiffLine[] {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const m = oldLines.length;
  const n = newLines.length;

  // Fallback rápido para arquivos muito grandes (>1500 linhas) mantendo complexidade O(N)
  if (m * n > 2_250_000) {
    const maxLen = Math.max(m, n);
    const diff: DiffLine[] = [];
    for (let i = 0; i < maxLen; i++) {
      const a = oldLines[i];
      const b = newLines[i];
      if (a === b) {
        if (a !== undefined) {
          diff.push({ type: 'same', lineNum: i + 1, oldLineNum: i + 1, newLineNum: i + 1, text: a });
        }
      } else {
        if (a !== undefined) {
          diff.push({ type: 'removed', lineNum: i + 1, oldLineNum: i + 1, newLineNum: null, text: a });
        }
        if (b !== undefined) {
          diff.push({ type: 'added', lineNum: i + 1, oldLineNum: null, newLineNum: i + 1, text: b });
        }
      }
    }
    return diff;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i]![j] = (dp[i + 1]?.[j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]?.[j] ?? 0, dp[i]?.[j + 1] ?? 0);
      }
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      diff.push({ type: 'same', lineNum: j + 1, oldLineNum: i + 1, newLineNum: j + 1, text: oldLines[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      diff.push({ type: 'removed', lineNum: i + 1, oldLineNum: i + 1, newLineNum: null, text: oldLines[i]! });
      i++;
    } else {
      diff.push({ type: 'added', lineNum: j + 1, oldLineNum: null, newLineNum: j + 1, text: newLines[j]! });
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: 'removed', lineNum: i + 1, oldLineNum: i + 1, newLineNum: null, text: oldLines[i]! });
    i++;
  }
  while (j < n) {
    diff.push({ type: 'added', lineNum: j + 1, oldLineNum: null, newLineNum: j + 1, text: newLines[j]! });
    j++;
  }
  return diff;
}

/**
 * Agrupa blocos contíguos de remoções e adições em linhas pareadas lado a lado,
 * mantendo o alinhamento vertical entre o arquivo original e o proposto.
 */
export function buildSideBySideRows(diff: DiffLine[]): SideBySideDiffRow[] {
  const rows: SideBySideDiffRow[] = [];
  let idx = 0;
  while (idx < diff.length) {
    const cur = diff[idx]!;
    if (cur.type === 'same') {
      rows.push({ left: cur, right: cur });
      idx++;
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (idx < diff.length && diff[idx]!.type !== 'same') {
      if (diff[idx]!.type === 'removed') removed.push(diff[idx]!);
      else added.push(diff[idx]!);
      idx++;
    }
    const maxLen = Math.max(removed.length, added.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        left: removed[k] ?? null,
        right: added[k] ?? null,
      });
    }
  }
  return rows;
}
