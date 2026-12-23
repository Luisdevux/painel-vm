import type { Tone } from '@/components/ui/status-dot';

/** Textos aceitam `código`, **negrito** e [link](/rota). */
export interface DocStep {
  title: string;
  text?: string;
  code?: string;
}

export type DocBlock =
  | { type: 'text'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'steps'; items: DocStep[] }
  | { type: 'flow'; items: Array<{ title: string; text: string }> }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'code'; title: string; lang: string; code: string }
  | { type: 'note'; tone: Tone; title: string; text?: string };

export interface DocSection {
  id: string;
  title: string;
  description?: string;
  blocks: DocBlock[];
}

export interface DocTopic {
  id: string;
  label: string;
  sections: DocSection[];
}
