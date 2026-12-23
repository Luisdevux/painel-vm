import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { SearchInput } from '@/components/shared/SearchInput';
import { SectionTabs } from '@/components/shared/SectionTabs';
import { useSectionTab } from '@/core/hooks/use-section-tab';
import { CopyButton } from '../components/CopyButton';
import { DocSearchResults } from '../components/DocSearchResults';
import { docAnchor, DocTopicView } from '../components/DocTopicView';
import { DOC_TOPICS } from '../content';
import { guideToMarkdown } from '../lib/doc-markdown';
import { searchDocs } from '../lib/doc-search';

export function DocsPage() {
  const [query, setQuery] = useState('');
  const topicIds = useMemo(() => DOC_TOPICS.map((t) => t.id), []);
  const [openTopic, setOpenTopic] = useSectionTab<string>(topicIds, topicIds[0] ?? 'deploy', 'secao');
  const [target, setTarget] = useState<string | null>(null);
  const matches = useMemo(() => searchDocs(DOC_TOPICS, query), [query]);
  const searching = query.trim() !== '';

  const openSection = (topicId: string, sectionId: string) => {
    setQuery('');
    setOpenTopic(topicId);
    setTarget(docAnchor(topicId, sectionId));
  };

  useEffect(() => {
    const element = target && !searching ? document.getElementById(target) : null;
    if (!element) return;
    element.scrollIntoView({ block: 'start' });
    setTarget(null);
  }, [target, searching, openTopic]);

  const currentTopicId = DOC_TOPICS.find((t) => t.id === openTopic)?.id ?? DOC_TOPICS[0]?.id;

  return (
    <div className="space-y-4">
      <link rel="alternate" type="text/markdown" href={`/docs/${currentTopicId}.md`} />
      <PageHeader
        title="Documentação"
        description="Guias internos de operação, deploy, segurança, diagnóstico e automação do VM Control."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={query}
              onChange={(val) => setQuery(val)}
              placeholder="Buscar no guia"
              aria-label="Buscar no guia"
              className="h-8 w-52"
            />
            <CopyButton
              text={() => guideToMarkdown(DOC_TOPICS)}
              name="o guia inteiro"
              label="Copiar para IA"
            />
          </div>
        }
      />
      {searching ? (
        <DocSearchResults matches={matches} onOpenSection={openSection} />
      ) : (
        <SectionTabs
          lazy
          tabs={DOC_TOPICS.map((topic) => ({
            id: topic.id,
            label: topic.label,
            content: <DocTopicView topic={topic} onOpenSection={openSection} />,
          }))}
        />
      )}
    </div>
  );
}
