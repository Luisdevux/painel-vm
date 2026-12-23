import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Moon, Palette, ShieldCheck, Sun } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { FIXED_BOTTOM_NAV, FIXED_TOP_NAV, NAV_SECTIONS } from './navigation';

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
        const target = e.target;
        if (target instanceof Element && target.closest('.xterm')) {
          return;
        }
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

  const groups = [
    { title: 'Principal', items: FIXED_TOP_NAV },
    ...NAV_SECTIONS.map((s) => ({ title: s.title, items: s.items })),
    { title: 'Ajuda & Painel', items: FIXED_BOTTOM_NAV },
  ];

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
          <CommandItem onSelect={() => go('/settings?tab=appearance')}>
            <Palette className="h-4 w-4" />
            <span>Personalizar temas, cores e aparência</span>
          </CommandItem>
        </CommandGroup>

        {groups.map((group) => (
          <CommandGroup key={group.title} heading={group.title}>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.path}
                  value={`${item.label} ${item.description} ${(item.keywords ?? []).join(' ')}`}
                  onSelect={() => go(item.path)}
                >
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="flex-1">{item.label}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
