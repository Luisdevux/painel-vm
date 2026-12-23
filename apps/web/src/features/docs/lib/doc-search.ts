import { sectionToMarkdown } from './doc-markdown';
import type { DocSection, DocTopic } from './doc-types';

export interface DocMatch {
  topic: DocTopic;
  section: DocSection;
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Seções com todas as palavras buscadas; correspondências no título aparecem primeiro. */
export function searchDocs(topics: DocTopic[], query: string): DocMatch[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hasAll = (text: string) => {
    const haystack = normalize(text);
    return words.every((word) => haystack.includes(word));
  };
  const matches = topics.flatMap((topic) =>
    topic.sections
      .filter((section) => hasAll(sectionToMarkdown(section)))
      .map((section) => ({ topic, section })),
  );
  return [
    ...matches.filter((m) => hasAll(m.section.title)),
    ...matches.filter((m) => !hasAll(m.section.title)),
  ];
}
