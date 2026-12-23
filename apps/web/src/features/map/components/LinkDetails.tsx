import type { MapEdge } from '@vmcontrol/shared';
import type { MapStateApi } from '../hooks/use-map-state';
import { fullName, type MapTree } from '../lib/map-tree';
import { DetailBlock, DetailRow, DetailsShell, GoToNode } from './DetailsShell';

function EdgeFacts({ edge }: { edge: MapEdge }) {
  return (
    <>
      <p className="mb-1 mt-3 text-sm">{edge.what}</p>
      <dl>
        <DetailRow label="Como">{edge.how}</DetailRow>
        <DetailRow label="Se parar">{edge.ifStops}</DetailRow>
        <DetailRow label="Certeza">{edge.confirmed ? 'Confirmada' : 'Deduzida'}</DetailRow>
        <DetailRow label="Como sei">{edge.evidence}</DetailRow>
        {!edge.active && <DetailRow label="Agora">Parada: uma das pontas está desligada</DetailRow>}
      </dl>
    </>
  );
}

interface LinkDetailsProps {
  tree: MapTree;
  edges: MapEdge[];
  from: string;
  to: string;
  state: MapStateApi;
}

export function LinkDetails({ tree, edges, from, to, state }: LinkDetailsProps) {
  const isGroup = edges.length > 1;
  return (
    <DetailsShell
      title={`${tree.nodes.get(from)!.name} para ${tree.nodes.get(to)!.name}`}
      subtitle={isGroup ? `${edges.length} ligações nesta linha` : 'Ligação'}
      onClose={state.close}
    >
      {edges.map((edge) => (
        <div key={`${edge.from}>${edge.to}`} className={isGroup ? 'mt-5' : undefined}>
          {isGroup && (
            <h3 className="text-xs font-medium">
              {fullName(tree, edge.from)} para {fullName(tree, edge.to)}
            </h3>
          )}
          <EdgeFacts edge={edge} />
        </div>
      ))}
      <DetailBlock title="Pontas">
        <GoToNode name={fullName(tree, from)} hint="Origem" onClick={() => state.reveal(from)} />
        <GoToNode name={fullName(tree, to)} hint="Destino" onClick={() => state.reveal(to)} />
      </DetailBlock>
    </DetailsShell>
  );
}
