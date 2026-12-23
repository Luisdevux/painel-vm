import type { MapEdge } from '@vmcontrol/shared';
import { HEADER, type Box, type MapLayout } from './map-layout';
import type { MapFilter, MapTree } from './map-tree';

export interface MapLink {
  key: string;
  from: string;
  to: string;
  edges: MapEdge[];
  labels: string[];
  isConfirmed: boolean;
  isActive: boolean;
}

export function mergeLinks(tree: MapTree, layout: MapLayout): MapLink[] {
  const visible = (id: string) =>
    layout.boxes.has(id) ? id : tree.ancestorsOf(id).find((a) => layout.boxes.has(a));
  const links = new Map<string, MapLink>();
  for (const edge of tree.edges) {
    const from = visible(edge.from);
    const to = visible(edge.to);
    if (!from || !to || tree.isInside(from, to) || tree.isInside(to, from)) continue;
    const key = `${from}>${to}`;
    const link =
      links.get(key) ?? { key, from, to, edges: [], labels: [], isConfirmed: false, isActive: false };
    link.edges.push(edge);
    if (!link.labels.includes(edge.label)) link.labels.push(edge.label);
    link.isConfirmed ||= edge.confirmed;
    link.isActive ||= edge.active;
    links.set(key, link);
  }
  return [...links.values()];
}

export interface Curve {
  path: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  isLoop: boolean;
}

const middle = (box: Box) => box.y + (box.isOpen ? HEADER / 2 : box.height / 2);

export function curveBetween(a: Box, b: Box): Curve {
  const from = { x: 0, y: middle(a) };
  const to = { x: 0, y: middle(b) };
  let c1: number;
  let c2: number;
  let isLoop = false;
  if (b.x >= a.x + a.width - 1) {
    from.x = a.x + a.width;
    to.x = b.x;
    const pull = Math.min(60, (to.x - from.x) / 2 + 8);
    c1 = from.x + pull;
    c2 = to.x - pull;
  } else if (b.x + b.width <= a.x + 1) {
    from.x = a.x;
    to.x = b.x + b.width;
    const pull = Math.min(60, (from.x - to.x) / 2 + 8);
    c1 = from.x - pull;
    c2 = to.x + pull;
  } else {
    from.x = a.x + a.width;
    to.x = b.x + b.width;
    c1 = c2 = Math.max(from.x, to.x) + 34;
    isLoop = true;
  }
  return { path: `M${from.x},${from.y}C${c1},${from.y} ${c2},${to.y} ${to.x},${to.y}`, from, to, isLoop };
}

export interface Highlight {
  link: string | null;
  node: string | null;
  filter: MapFilter;
  hasQuery: boolean;
}

export function classifyLink(
  tree: MapTree,
  link: MapLink,
  { link: chosen, node, filter, hasQuery }: Highlight,
) {
  const isFromInside = node !== null && tree.isInside(link.from, node);
  const isToInside = node !== null && tree.isInside(link.to, node);
  let isOn = false;
  if (chosen) isOn = chosen === link.key;
  else if (node) isOn = isFromInside !== isToInside;
  else if (!hasQuery && filter !== 'all' && filter !== 'warnings') {
    isOn = link.edges.some((e) => e.lenses.includes(filter));
  }

  const hasChoice = chosen !== null || node !== null || filter !== 'all' || hasQuery;
  return { isOn, isDim: !isOn && hasChoice && !(isFromInside && isToInside) };
}

export function findRelated(
  tree: MapTree,
  links: MapLink[],
  highlight: Highlight,
): Set<string> | null {
  const related = new Set<string>();
  const add = (id: string) => [id, ...tree.ancestorsOf(id)].forEach((i) => related.add(i));
  if (highlight.link) {
    const link = links.find((l) => l.key === highlight.link);
    if (!link) return null;
    add(link.from);
    add(link.to);
    return related;
  }
  if (!highlight.node) return null;
  add(highlight.node);
  for (const link of links) {
    if (!classifyLink(tree, link, highlight).isOn) continue;
    add(link.from);
    add(link.to);
  }
  return related;
}

export interface LinkLabel {
  key: string;
  text: string;
  x: number;
  y: number;
  anchor: 'start' | 'end';
}

export function placeLabels(links: Array<{ link: MapLink; curve: Curve }>): LinkLabel[] {
  const labels: LinkLabel[] = [];
  const seen = new Set<string>();
  for (const { link, curve } of links) {
    if (curve.isLoop) continue;
    const arriving = links.filter((l) => l.link.to === link.to).length;
    const leaving = links.filter((l) => l.link.from === link.from).length;
    const isAtStart = arriving > leaving;
    const near = isAtStart ? curve.from : curve.to;
    const far = isAtStart ? curve.to : curve.from;
    const side = Math.sign(far.x - near.x);
    const text =
      link.labels.length > 2 ? `${link.labels.length} ligações` : link.labels.join(', ');
    const id = `${isAtStart ? link.from : link.to}|${text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const x = near.x + side * (isAtStart ? 10 : 14);
    let y = near.y - 7;
    while (labels.some((l) => Math.abs(l.x - x) < 70 && Math.abs(l.y - y) < 14)) y += 20;
    labels.push({ key: id, text, x, y, anchor: side > 0 ? 'start' : 'end' });
  }
  return labels;
}
