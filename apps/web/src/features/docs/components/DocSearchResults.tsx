import { EmptyText } from '@/components/shared/sections';
import type { DocMatch } from '../lib/doc-search';

interface DocSearchResultsProps {
  matches: DocMatch[];
  onOpenSection: (topicId: string, sectionId: string) => void;
}

export function DocSearchResults({ matches, onOpenSection }: DocSearchResultsProps) {
  if (matches.length === 0) {
    return <EmptyText>Nada encontrado. Tente uma palavra só, como “backup”.</EmptyText>;
  }
  return (
    <div className="divide-y rounded-xl border bg-card px-4">
      {matches.map(({ topic, section }) => (
        <div
          key={`${topic.id}-${section.id}`}
          className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenSection(topic.id, section.id)}
              className="cursor-pointer rounded text-left text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {section.title}
            </button>
            {section.description && (
              <p className="mt-0.5 text-xs text-muted-foreground">{section.description}</p>
            )}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">{topic.label}</span>
        </div>
      ))}
    </div>
  );
}
