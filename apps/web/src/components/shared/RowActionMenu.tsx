import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface RowActionMenuProps {
  label: string;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  contentClassName?: string;
}

/** Menu de ações 3-pontos padronizado para linhas densas e responsividade em 390px. */
export function RowActionMenu({
  label,
  children,
  align = 'end',
  contentClassName,
}: RowActionMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={label}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={contentClassName ?? 'min-w-[180px]'}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
