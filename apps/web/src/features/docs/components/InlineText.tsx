import { Link } from 'react-router-dom';
import { parseInline } from '../lib/doc-inline';

export function InlineText({ text }: { text: string }) {
  return parseInline(text).map((part, i) => {
    switch (part.type) {
      case 'code':
        return (
          <code key={i} className="break-words rounded bg-muted px-1 py-px font-mono text-[0.9em] text-foreground">
            {part.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={i} className="font-medium text-foreground">
            {part.value}
          </strong>
        );
      case 'link':
        return (
          <Link key={i} to={part.href} className="text-foreground underline underline-offset-4 hover:no-underline">
            {part.value}
          </Link>
        );
      default:
        return part.value;
    }
  });
}
