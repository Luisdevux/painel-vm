import type { CSSProperties } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/core/utils/cn';

const MASKED = { WebkitTextSecurity: 'disc' } as CSSProperties;

interface SecretValueInputProps {
  value: string;
  visible: boolean;
  onChange: (value: string) => void;
  placeholder?: string;
}

/** Valor de Secret. Usa textarea quando há múltiplas linhas para não perder quebras ao editar. */
export function SecretValueInput({
  value,
  visible,
  onChange,
  placeholder = 'valor secreto',
}: SecretValueInputProps) {
  if (value.includes('\n')) {
    return (
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={Math.min(6, value.split('\n').length)}
        style={visible ? undefined : MASKED}
        spellCheck={false}
        autoComplete="off"
        aria-label="Valor"
        placeholder={placeholder}
        className={cn(
          'w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs',
          'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        )}
      />
    );
  }
  return (
    <Input
      type={visible ? 'text' : 'password'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label="Valor"
      className="font-mono text-xs"
    />
  );
}
