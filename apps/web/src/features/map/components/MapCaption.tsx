import type { SystemMap } from '@vmcontrol/shared';
import { warningIds, type MapFilter, type MapMode, type MapTree } from '../lib/map-tree';

interface MapCaptionProps {
  map: SystemMap;
  tree: MapTree;
  filter: MapFilter;
  mode: MapMode;
}

export function MapCaption({ map, tree, filter, mode }: MapCaptionProps) {
  if (filter === 'all') {
    const action =
      mode === 'levels' ? 'Clique para descer um nível' : 'Clique num item para abrir';
    return `${action}, ou numa linha para saber o que ela faz.`;
  }
  const warnings = warningIds(tree).length;
  const { title, detail } =
    filter !== 'warnings'
      ? (map.findings.find((f) => f.lens === filter) ?? { title: '', detail: '' })
      : warnings === 0
        ? { title: 'Nada pede atenção.', detail: '' }
        : {
            title: `${warnings} ${warnings === 1 ? 'ponto pede' : 'pontos pedem'} atenção.`,
            detail: 'Clique em cada um para ver o motivo.',
          };
  return (
    <>
      <strong className="font-medium text-foreground">{title}</strong> {detail}
    </>
  );
}
