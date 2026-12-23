import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

export function CopyButton({ text, name, label }: { text: () => string; name: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied(true);
    } catch {
      toast.error('O navegador não deixou copiar. Selecione o texto e copie.');
    }
  };

  const Icon = copied ? Check : Copy;
  return (
    <Button
      type="button"
      size={label ? 'sm' : 'icon'}
      variant={label ? 'outline' : 'ghost'}
      aria-label={label ? undefined : `Copiar ${name}`}
      title={`Copiar ${name}`}
      onClick={() => void copy()}
    >
      <Icon className="h-3.5 w-3.5" />
      {label && (copied ? 'Copiado' : label)}
    </Button>
  );
}
