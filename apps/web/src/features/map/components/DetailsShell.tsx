import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function DetailsShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label="Detalhes"
      data-map-sheet=""
      className="map-side overflow-y-auto border-border bg-background px-4 pb-6 pt-4 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:max-h-[45dvh] max-lg:border-t lg:w-[340px] lg:shrink-0 lg:border-l lg:px-5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Fechar detalhes"
          onClick={onClose}
          className="-mr-2 -mt-1.5 text-muted-foreground"
        >
          <X />
        </Button>
      </div>
      {children}
    </aside>
  );
}

export function DetailRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b py-2 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function DetailBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-0.5 text-xs text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function GoToNode({
  name,
  hint,
  onClick,
}: {
  name: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer justify-between gap-4 border-b py-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="min-w-0 [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-[3px]">
        {name}
      </span>
      <span className="max-w-[55%] text-right text-muted-foreground">{hint}</span>
    </button>
  );
}
