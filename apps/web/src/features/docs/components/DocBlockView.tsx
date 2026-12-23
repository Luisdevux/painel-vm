import { Notice } from '@/components/shared/Notice';
import { Output } from '@/components/ui/output';
import type { Tone } from '@/components/ui/status-dot';
import type { DocBlock } from '../lib/doc-types';
import { CopyButton } from './CopyButton';
import { InlineText } from './InlineText';

const TONE_TO_NOTICE: Record<Tone, 'info' | 'warning' | 'error' | 'ok'> = {
  ok: 'ok',
  warning: 'warning',
  error: 'error',
  off: 'info',
};

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-4">
        <p className="min-w-0 break-words text-xs text-muted-foreground">{title}</p>
        <CopyButton text={() => code} name={title} />
      </div>
      <Output tabIndex={0} aria-label={title} className="max-h-[420px]">
        {code}
      </Output>
    </div>
  );
}

export function DocBlockView({ block }: { block: DocBlock }) {
  switch (block.type) {
    case 'text':
      return (
        <p className="max-w-[72ch] text-sm leading-relaxed text-foreground/90">
          <InlineText text={block.text} />
        </p>
      );
    case 'list':
      return (
        <ul className="divide-y divide-border/60 rounded-lg border bg-card/50 px-4">
          {block.items.map((item) => (
            <li key={item} className="py-2.5 text-sm leading-relaxed">
              <InlineText text={item} />
            </li>
          ))}
        </ul>
      );
    case 'steps':
      return (
        <ol className="divide-y divide-border/60 rounded-lg border bg-card/50 px-4">
          {block.items.map((step, i) => (
            <li key={step.title} className="flex gap-3.5 py-3 text-sm">
              <span aria-hidden className="w-4 shrink-0 font-mono text-xs tabular-nums text-muted-foreground pt-0.5">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <InlineText text={step.title} />
                </p>
                {step.text && (
                  <p className="mt-0.5 max-w-[72ch] text-xs leading-relaxed text-muted-foreground">
                    <InlineText text={step.text} />
                  </p>
                )}
                {step.code && (
                  <div className="mt-2 flex items-start gap-2">
                    <Output tabIndex={0} aria-label={`Comando: ${step.title}`} className="min-w-0 flex-1">
                      {step.code}
                    </Output>
                    <CopyButton text={() => step.code ?? ''} name="comando" />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      );
    case 'flow':
      return (
        <ol className="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
          {block.items.map((item, i) => (
            <li key={item.title} className="rounded-lg border bg-card/60 p-3.5">
              <p className="text-sm font-medium">
                <span aria-hidden className="mr-1.5 font-mono text-xs text-muted-foreground">
                  {i + 1}.
                </span>
                {item.title}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                <InlineText text={item.text} />
              </p>
            </li>
          ))}
        </ol>
      );
    case 'table':
      return (
        <div className="overflow-x-auto rounded-lg border bg-card/50">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 text-muted-foreground">
              <tr>
                {block.head.map((title) => (
                  <th key={title} scope="col" className="px-3.5 py-2.5 font-semibold">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {block.rows.map((cells, idx) => (
                <tr key={idx}>
                  {cells.map((cell, ci) => (
                    <td key={ci} className="px-3.5 py-2.5 align-top leading-relaxed">
                      <InlineText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return <CodeBlock title={block.title} code={block.code} />;
    case 'note':
      return (
        <Notice tone={TONE_TO_NOTICE[block.tone]} title={block.title}>
          {block.text ? <InlineText text={block.text} /> : null}
        </Notice>
      );
  }
}
