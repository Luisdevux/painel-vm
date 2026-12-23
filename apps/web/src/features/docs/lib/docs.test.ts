import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from '@/components/layout/navigation';
import { DOC_TOPICS } from '../content';
import { parseInline } from './doc-inline';
import { guideToMarkdown, llmsIndex, sectionToMarkdown, topicToMarkdown } from './doc-markdown';
import { searchDocs } from './doc-search';

const guide = guideToMarkdown(DOC_TOPICS);
const pages = NAV_ITEMS.map((item) => item.path);

describe('documentação', () => {
  it('os arquivos para IA estão iguais à página', async () => {
    await expect(llmsIndex(DOC_TOPICS)).toMatchFileSnapshot('../../../../public/llms.txt');
    for (const topic of DOC_TOPICS) {
      await expect(topicToMarkdown(topic)).toMatchFileSnapshot(
        `../../../../public/docs/${topic.id}.md`,
      );
    }
  });

  it('só tem links para telas que existem', () => {
    const links = [...guide.matchAll(/\]\((\/[^)]*)\)/g)].map((m) => m[1]);
    expect(links.filter((link) => !pages.includes(link ?? ''))).toEqual([]);
  });

  it('não repete id de aba nem de seção', () => {
    const ids = DOC_TOPICS.flatMap((t) => [t.id, ...t.sections.map((s) => `${t.id}/${s.id}`)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('não vaza IP público, e-mail, token nem nomes pessoais', () => {
    const ips = [...guide.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)].map((m) => m[0]);
    expect(ips.filter((ip) => ip !== '0.0.0.0' && ip !== '127.0.0.1')).toEqual([]);
    expect(guide).not.toMatch(/@(gmail|hotmail|outlook)\./);
    expect(guide).not.toMatch(/\b(ghp_|glpat-|dckr_pat_|AKIA)/);
    expect(guide).not.toMatch(/eduardotartas|ks3-oracle|vps-infra|rango-prod|ruido-prod|ano-novo|fotofolha/i);
  });

  it('separa código, negrito e link', () => {
    expect(parseInline('abra [Projetos](/projects), **depois** `x`')).toEqual([
      { type: 'text', value: 'abra ' },
      { type: 'link', value: 'Projetos', href: '/projects' },
      { type: 'text', value: ', ' },
      { type: 'strong', value: 'depois' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'x' },
    ]);
  });

  it('escapa a barra vertical nas tabelas', () => {
    const md = sectionToMarkdown({
      id: 'a',
      title: 'A',
      blocks: [{ type: 'table', head: ['x'], rows: [['a|b']] }],
    });
    expect(md).toContain('| a\\|b |');
  });

  it('busca sem acento e prioriza título', () => {
    expect(searchDocs(DOC_TOPICS, 'oomkilled')).toHaveLength(1);
    expect(searchDocs(DOC_TOPICS, 'backup s3')[0]?.topic.id).toBe('data');
    expect(searchDocs(DOC_TOPICS, '  ')).toEqual([]);
  });
});
