export interface KvEntry {
  id: string;
  key: string;
  value: string;
  visible?: boolean;
}

export function recordToEntries(data: Record<string, string>, defaultVisible: boolean): KvEntry[] {
  return Object.entries(data)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value], idx) => ({
      id: `${idx}-${key}`,
      key,
      value,
      visible: defaultVisible,
    }));
}

export function entriesToRecord(entries: KvEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of entries) {
    const k = item.key.trim();
    if (!k) continue;
    out[k] = item.value;
  }
  return out;
}

const ENV_ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([^\s=#][^=\n]*?)[ \t]*=[ \t]*/;
const DOUBLE_QUOTED = /^"((?:\\[\s\S]|[^"\\])*)"[ \t]*(?:#[^\n]*)?(?=\n|$)/;
const SINGLE_QUOTED = /^'([^']*)'[ \t]*(?:#[^\n]*)?(?=\n|$)/;

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

function unescapeDoubleQuoted(value: string): string {
  return value.replace(/\\([nrt"\\])/g, (_, char: string) => ESCAPES[char] ?? char);
}

export function parseDotEnv(text: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  let rest = text.replace(/\r\n/g, '\n');
  while (rest) {
    const lineEnd = rest.indexOf('\n');
    const assignment = ENV_ASSIGNMENT.exec(rest);
    const key = assignment?.[1]?.trim();
    if (!assignment || !key) {
      if (lineEnd < 0) break;
      rest = rest.slice(lineEnd + 1);
      continue;
    }

    const raw = rest.slice(assignment[0].length);
    const double = DOUBLE_QUOTED.exec(raw);
    const single = double ? null : SINGLE_QUOTED.exec(raw);
    const plain = raw.split('\n', 1)[0] ?? '';
    if (double) parsed[key] = unescapeDoubleQuoted(double[1] ?? '');
    else if (single) parsed[key] = single[1] ?? '';
    else parsed[key] = plain.trim();

    rest = raw.slice((double ?? single)?.[0].length ?? plain.length).replace(/^\n/, '');
  }
  return parsed;
}

function escapeDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

export function formatDotEnv(entries: KvEntry[]): string {
  return entries
    .filter((e) => e.key.trim().length > 0)
    .map((e) => {
      const val = /[\s#"']/.test(e.value) ? `"${escapeDoubleQuoted(e.value)}"` : e.value;
      return `${e.key.trim()}=${val}`;
    })
    .join('\n');
}
