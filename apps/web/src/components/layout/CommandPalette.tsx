import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Badge } from '@/components/ui/badge';
import { NAV_SECTIONS } from './navigation';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sudoActive: boolean;
  onRequestSudo: () => void;
  onLockSudo: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  sudoActive,
  onRequestSudo,
  onLockSudo,
  theme,
  onToggleTheme,
}: CommandPaletteProps) {
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const go = (path: string) => {
    onOpenChange(false);
    navigate(path);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Buscar páginas, módulos ou ações rápidas..." />
      <CommandList>
        <CommandEmpty>Nenhum resultado encontrado.</CommandEmpty>

        <CommandGroup heading="Ações Rápidas">
          {sudoActive ? (
            <CommandItem
              onSelect={() => {
                onOpenChange(false);
                onLockSudo();
              }}
            >
              <Lock className="h-4 w-4 text-amber-500" />
              <span>Bloquear Modo Elevado (PIN) agora</span>
            </CommandItem>
          ) : (
            <CommandItem
              onSelect={() => {
                onOpenChange(false);
                onRequestSudo();
              }}
            >
              <ShieldCheck className="h-4 w-4 text-amber-500" />
              <span>Desbloquear Modo Elevado (PIN)</span>
            </CommandItem>
          )}
          <CommandItem
            onSelect={() => {
              onOpenChange(false);
              onToggleTheme();
            }}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            <span>Alternar para tema {theme === 'dark' ? 'claro' : 'escuro'}</span>
          </CommandItem>
        </CommandGroup>

        {NAV_SECTIONS.map((section) => (
          <CommandGroup key={section.title} heading={section.title}>
            {section.items.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.path}
                  value={`${item.label} ${(item.keywords ?? []).join(' ')}`}
                  onSelect={() => go(item.path)}
                >
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="flex-1">{item.label}</span>
                  {item.phase && (
                    <Badge variant="outline" className="text-[10px] font-mono">
                      Fase {item.phase}
                    </Badge>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
