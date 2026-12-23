import type { ReactNode } from 'react';
import { HIDEABLE_FIXED, NAV_SECTIONS, PROXY_TAB_ID } from '@/components/layout/navigation';
import { useSidebarLayout } from '@/components/layout/use-sidebar-layout';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { TabsContent } from '@/components/ui/tabs';
import { cn } from '@/core/utils/cn';

interface RowProps {
  id: string;
  label: string;
  isGroup?: boolean;
  isGroupHidden?: boolean;
  isNested?: boolean;
}

export function SettingsSidebarTab() {
  const { hidden, isReady, loadFailed, isCustomized, setVisible, restoreDefault } = useSidebarLayout();

  const renderRow = ({ id, label, isGroup, isGroupHidden, isNested }: RowProps) => (
    <label
      key={id}
      className={cn(
        'flex cursor-pointer items-center justify-between gap-3 border-b py-2.5 text-sm',
        isGroup && 'font-medium',
        isNested && 'pl-5',
        isGroupHidden && 'cursor-not-allowed text-muted-foreground',
      )}
    >
      <span className="min-w-0">{label}</span>
      <Switch
        checked={!isGroupHidden && !hidden.includes(id)}
        disabled={!isReady || isGroupHidden}
        onCheckedChange={(isVisible) => setVisible(id, isVisible)}
      />
    </label>
  );

  const renderGroup = (key: string, children: ReactNode) => (
    <div key={key} className="mb-7 break-inside-avoid">
      {children}
    </div>
  );

  return (
    <TabsContent value="sidebar" className="mt-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Escolha o que aparece no menu lateral. Itens ocultos continuam ativos e abrem pela busca (Ctrl K).
        </p>
        <Button size="sm" variant="outline" disabled={!isCustomized} onClick={restoreDefault}>
          Voltar ao padrão
        </Button>
      </div>
      {loadFailed && (
        <p className="mb-4 text-xs text-amber-600 dark:text-amber-400">
          O banco do painel não respondeu. Tentando novamente automaticamente.
        </p>
      )}
      <div className="gap-x-12 md:columns-2">
        {renderGroup(
          'fixed',
          HIDEABLE_FIXED.map((item) => renderRow({ id: item.path, label: item.label })),
        )}
        {NAV_SECTIONS.map((section) => {
          const isGroupHidden = hidden.includes(section.id);
          return renderGroup(
            section.id,
            <>
              {renderRow({ id: section.id, label: section.title, isGroup: true })}
              {section.items.flatMap((item) => [
                renderRow({ id: item.path, label: item.label, isGroupHidden, isNested: true }),
                item.path === '/domains' &&
                  renderRow({
                    id: PROXY_TAB_ID,
                    label: 'Aba Proxy reverso, em Domínios',
                    isNested: true,
                  }),
              ])}
            </>,
          );
        })}
      </div>
    </TabsContent>
  );
}
