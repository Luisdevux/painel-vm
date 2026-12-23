import { useEffect, useMemo, useState } from 'react';
import { ReactFlow, ReactFlowProvider, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import type { DatabaseModel } from '@vmcontrol/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/core/utils/cn';
import { buildModelGraph, describeRelation, tableTitle, type RelationEdge, type TableNode } from '../lib/model-graph';
import { TableNodeBox } from './TableNodeBox';

const NODE_TYPES = { table: TableNodeBox };
const FIT = { padding: 0.06, maxZoom: 1 };
const SMOOTH = { duration: 250 };

type Choice = { kind: 'table' | 'relation'; id: string } | null;

interface ModelCanvasProps {
  model: DatabaseModel;
  onlyKeys: boolean;
  search: string;
  isFull: boolean;
  onToggleFull: () => void;
}

/** Pontas das linhas: traço é "um", pé de galinha é "vários". */
function Markers() {
  const common = { viewBox: '0 0 12 12', markerWidth: 12, markerHeight: 12, refY: 6, orient: 'auto-start-reverse' };
  const line = { fill: 'none', stroke: 'context-stroke', strokeWidth: 1.2 };
  return (
    <svg aria-hidden="true" className="absolute h-0 w-0">
      <defs>
        <marker id="model-one" {...common} refX={12}>
          <path d="M6 1.5V10.5" {...line} />
        </marker>
        <marker id="model-many" {...common} refX={12}>
          <path d="M2 6L12 1M2 6L12 11" {...line} />
        </marker>
      </defs>
    </svg>
  );
}

function Canvas({ model, onlyKeys, search, isFull, onToggleFull }: ModelCanvasProps) {
  const graph = useMemo(() => buildModelGraph(model, onlyKeys), [model, onlyKeys]);
  const [nodes, setNodes, onNodesChange] = useNodesState<TableNode>(graph.nodes);
  const [choice, setChoice] = useState<Choice>(null);
  const { fitView, zoomIn, zoomOut } = useReactFlow();

  useEffect(() => {
    setNodes(graph.nodes);
    setChoice(null);
    const frame = requestAnimationFrame(() => void fitView(FIT));
    return () => cancelAnimationFrame(frame);
  }, [graph, setNodes, fitView]);

  useEffect(() => {
    const timer = setTimeout(() => void fitView({ ...FIT, ...SMOOTH }), 60);
    return () => clearTimeout(timer);
  }, [isFull, fitView]);

  const term = search.trim().toLowerCase();
  const found = useMemo(
    () =>
      new Set(
        term
          ? model.tables
              .filter((t) =>
                [tableTitle(t.id), ...t.columns.map((c) => c.name)].some((n) => n.toLowerCase().includes(term)),
              )
              .map((t) => t.id)
          : [],
      ),
    [model, term],
  );
  useEffect(() => {
    if (found.size > 0) void fitView({ ...FIT, ...SMOOTH, nodes: [...found].map((id) => ({ id })) });
  }, [found, fitView]);

  const active = graph.edges.filter((e) =>
    choice?.kind === 'relation'
      ? e.id === choice.id
      : choice
        ? e.source === choice.id || e.target === choice.id
        : false,
  );
  const related = new Set([
    ...(choice?.kind === 'table' ? [choice.id] : []),
    ...active.flatMap((e) => [e.source, e.target]),
  ]);
  const isDim = (id: string) => (term ? !found.has(id) : choice !== null && !related.has(id));

  const shownNodes = nodes.map((node) => ({
    ...node,
    data: { ...node.data, isDim: isDim(node.id), isFound: found.has(node.id) },
  }));
  const shownEdges = graph.edges.map((edge): RelationEdge => {
    const isActive = active.includes(edge);
    return {
      ...edge,
      zIndex: isActive ? 1 : 0,
      style: {
        stroke: isActive ? 'var(--foreground)' : 'var(--muted-foreground)',
        strokeWidth: isActive ? 1.8 : 1.1,
        strokeDasharray: edge.data!.relation.isInferred ? '4 4' : undefined,
        opacity: choice && !isActive ? 0.12 : 1,
      },
    };
  });

  const caption = choice
    ? active.length
      ? active.map((e) => describeRelation(e.data!.relation)).join(' · ')
      : `${tableTitle(choice.id)} não se liga a outra tabela`
    : 'Clique numa tabela ou numa linha para ver as ligações. Arraste para mover.';

  return (
    <div className={cn(isFull && 'flex min-h-0 flex-1 flex-col')}>
      <div className={cn('relative overflow-hidden rounded-lg border', isFull ? 'min-h-0 flex-1' : 'h-[55vh] min-h-80 sm:h-[68vh]')}>
        <Markers />
        <ReactFlow
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onNodeClick={(_event, node) => setChoice({ kind: 'table', id: node.id })}
          onEdgeClick={(_event, edge) => setChoice({ kind: 'relation', id: edge.id })}
          onPaneClick={() => setChoice(null)}
          nodesConnectable={false}
          deleteKeyCode={null}
          minZoom={0.1}
          maxZoom={2}
          fitView
          fitViewOptions={FIT}
          zoomOnScroll={isFull}
          preventScrolling={isFull}
          style={{ background: 'var(--background)' }}
        />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 pt-2">
        <p aria-live="polite" className="min-w-0 flex-1 basis-64 py-1.5 text-xs text-muted-foreground">
          {caption}
        </p>
        <div className="flex items-center">
          <Button variant="ghost" size="sm" aria-label="Afastar" onClick={() => void zoomOut(SMOOTH)}>
            −
          </Button>
          <Button variant="ghost" size="sm" aria-label="Aproximar" onClick={() => void zoomIn(SMOOTH)}>
            +
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void fitView({ ...FIT, ...SMOOTH })}>
            Enquadrar
          </Button>
          <Button variant="ghost" size="sm" onClick={onToggleFull}>
            {isFull ? 'Sair da tela cheia' : 'Tela cheia'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ModelCanvas(props: ModelCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
