import { HelpCircle } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/core/utils/cn';
import { usePanelPreferences } from '@/features/overview/hooks/use-overview';

interface InfoTipProps {
  text: string;
  label?: string;
  className?: string;
}

/**
 * Dica contextual amigável para iniciantes.
 * Respeita automaticamente a preferência global `showBeginnerTips` em Configurações > Preferências.
 */
export function InfoTip({ text, label = 'Mais informações', className }: InfoTipProps) {
  const { data: prefs } = usePanelPreferences();

  if (prefs && prefs.showBeginnerTips === false) {
    return null;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            'inline-flex shrink-0 cursor-help items-center text-muted-foreground/75 transition-colors hover:text-foreground',
            className,
          )}
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs font-normal normal-case leading-relaxed tracking-normal">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
