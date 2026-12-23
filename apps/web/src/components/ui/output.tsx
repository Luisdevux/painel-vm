import type { HTMLAttributes } from 'react';
import { cn } from '@/core/utils/cn';

/** Bloco de saída de comandos/logs sempre escuro para legibilidade em ambos os temas. */
export function Output({ className, ...props }: HTMLAttributes<HTMLPreElement>) {
  return (
    <pre
      className={cn(
        'overflow-auto rounded-lg border border-zinc-800 bg-[#08080a] p-3 font-mono text-xs leading-relaxed text-zinc-200',
        className,
      )}
      {...props}
    />
  );
}
