import type { MapEdge, MapNode } from '@vmcontrol/shared';

type NodeInput = Pick<MapNode, 'id' | 'name' | 'summary'> & Partial<MapNode>;
type EdgeInput = Pick<
  MapEdge,
  'from' | 'to' | 'label' | 'lenses' | 'what' | 'how' | 'ifStops' | 'evidence'
> &
  Partial<Pick<MapEdge, 'confirmed'>>;

export class MapGraph {
  readonly nodes = new Map<string, MapNode>();
  private readonly links = new Map<string, EdgeInput>();

  node(input: NodeInput): string {
    this.nodes.set(input.id, {
      parent: null,
      column: 0,
      state: 'ok',
      route: null,
      facts: [],
      warning: null,
      external: false,
      isProject: false,
      isPod: false,
      ...input,
    });
    return input.id;
  }

  edge(input: EdgeInput): void {
    const key = `${input.from}>${input.to}`;
    if (!this.links.has(key)) this.links.set(key, input);
  }

  confirm(from: string, to: string): boolean {
    const link = this.links.get(`${from}>${to}`);
    if (!link) return false;
    if (!link.confirmed) Object.assign(link, { confirmed: true, evidence: 'Conexão vista aberta' });
    return true;
  }

  children(id: string): MapNode[] {
    return [...this.nodes.values()].filter((n) => n.parent === id);
  }

  edges(): MapEdge[] {
    return [...this.links.values()].flatMap((link) => {
      const from = this.nodes.get(link.from);
      const to = this.nodes.get(link.to);
      if (!from || !to || from === to) return [];
      return [{ confirmed: true, ...link, active: from.state !== 'off' && to.state !== 'off' }];
    });
  }
}
