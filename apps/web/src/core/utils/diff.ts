export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  lineNum: number;
  text: string;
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
        if (a !== undefined) diff.push({ type: 'same', lineNum: i + 1, text: a });
      } else {
        if (a !== undefined) diff.push({ type: 'removed', lineNum: i + 1, text: a });
        if (b !== undefined) diff.push({ type: 'added', lineNum: i + 1, text: b });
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
      diff.push({ type: 'same', lineNum: j + 1, text: oldLines[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      diff.push({ type: 'removed', lineNum: i + 1, text: oldLines[i]! });
      i++;
    } else {
      diff.push({ type: 'added', lineNum: j + 1, text: newLines[j]! });
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: 'removed', lineNum: i + 1, text: oldLines[i]! });
    i++;
  }
  while (j < n) {
    diff.push({ type: 'added', lineNum: j + 1, text: newLines[j]! });
    j++;
  }
  return diff;
}
