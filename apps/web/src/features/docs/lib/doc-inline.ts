export type InlinePart =
  | { type: 'text' | 'code' | 'strong'; value: string }
  | { type: 'link'; value: string; href: string };

const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)/g;

/** Separa `código`, **negrito** e [link](/rota) do texto comum. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) parts.push({ type: 'text', value: text.slice(last, match.index) });
    const [whole, code, strong, label, href] = match;
    if (code !== undefined) parts.push({ type: 'code', value: code });
    else if (strong !== undefined) parts.push({ type: 'strong', value: strong });
    else parts.push({ type: 'link', value: label ?? '', href: href ?? '' });
    last = match.index + whole.length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}
