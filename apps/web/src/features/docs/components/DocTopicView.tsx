import { sectionToMarkdown } from '../lib/doc-markdown';
import type { DocTopic } from '../lib/doc-types';
import { CopyButton } from './CopyButton';
import { DocBlockView } from './DocBlockView';

export const docAnchor = (topicId: string, sectionId: string) => `doc-${topicId}-${sectionId}`;

interface DocTopicViewProps {
  topic: DocTopic;
  onOpenSection: (topicId: string, sectionId: string) => void;
}

export function DocTopicView({ topic, onOpenSection }: DocTopicViewProps) {
  return (
    <div className="gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_190px]">
      <div className="min-w-0 space-y-10">
        {topic.sections.map((section) => (
          <section key={section.id} id={docAnchor(topic.id, section.id)} className="relative scroll-mt-20">
            <div className="mb-4 flex items-start justify-between gap-4 border-b pb-2.5">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-tight">{section.title}</h2>
                {section.description && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{section.description}</p>
                )}
              </div>
              <CopyButton text={() => sectionToMarkdown(section)} name={`seção ${section.title}`} />
            </div>
            <div className="space-y-4">
              {section.blocks.map((block, i) => (
                <DocBlockView key={i} block={block} />
              ))}
            </div>
          </section>
        ))}
      </div>
      <nav aria-label={`Seções de ${topic.label}`} className="hidden lg:block">
        <ul className="sticky top-20 space-y-2 border-l pl-3 text-xs">
          {topic.sections.map((section) => (
            <li key={section.id}>
              <button
                type="button"
                onClick={() => onOpenSection(topic.id, section.id)}
                className="cursor-pointer rounded text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {section.title}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
