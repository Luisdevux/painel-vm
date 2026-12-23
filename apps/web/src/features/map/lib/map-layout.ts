import type { MapMode, MapTree } from './map-tree';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  isOpen: boolean;
}

export interface MapLayout {
  boxes: Map<string, Box>;
  width: number;
  height: number;
}

const GAP_X = 92;
const GAP_Y = 14;
const PADDING = 16;
export const HEADER = 46;
const ROW = 54;
const ROW_WITH_PODS = 68;

interface Size {
  width: number;
  height: number;
  inner?: Block;
}
interface Block {
  columns: Array<{ items: Array<{ id: string; size: Size }>; width: number; height: number }>;
  width: number;
  height: number;
}

export const showsPods = (tree: MapTree, id: string) => {
  const node = tree.nodes.get(id)!;
  return (
    !node.isPod &&
    node.parent !== null &&
    tree.childrenOf(id).some((c) => !tree.nodes.get(c)!.isPod && tree.podsOf(c).length > 0)
  );
};

function measure(tree: MapTree, id: string, open: ReadonlySet<string>): Size {
  const columns = tree.columnsOf(id);
  if (columns.length === 0 || !open.has(id)) {
    const node = tree.nodes.get(id)!;
    return {
      width: node.isProject || node.parent === null ? 196 : 186,
      height: showsPods(tree, id) ? ROW_WITH_PODS : ROW,
    };
  }
  const inner = stack(tree, columns, open);
  return { width: inner.width + PADDING * 2, height: inner.height + HEADER + PADDING, inner };
}

function stack(tree: MapTree, columns: string[][], open: ReadonlySet<string>): Block {
  const sized = columns.map((ids) => {
    const items = ids.map((id) => ({ id, size: measure(tree, id, open) }));
    return {
      items,
      width: Math.max(...items.map((i) => i.size.width)),
      height: items.reduce((sum, i) => sum + i.size.height + GAP_Y, -GAP_Y),
    };
  });
  return {
    columns: sized,
    width: sized.reduce((sum, c) => sum + c.width + GAP_X, -GAP_X),
    height: Math.max(0, ...sized.map((c) => c.height)),
  };
}

function columnsAround(tree: MapTree, focus: string): string[][] {
  const parents = tree.ancestorsOf(focus);
  const lift = (id: string) => {
    let top = id;
    for (const ancestor of tree.ancestorsOf(id)) {
      if (parents.includes(ancestor)) break;
      top = ancestor;
    }
    return top;
  };
  const before = new Set<string>();
  const after = new Set<string>();
  for (const { from, to } of tree.edges) {
    const isFromInside = tree.isInside(from, focus);
    const isToInside = tree.isInside(to, focus);
    if (isToInside && !isFromInside) before.add(lift(from));
    if (isFromInside && !isToInside) after.add(lift(to));
  }
  for (const id of before) after.delete(id);
  return [[...before], [focus], [...after]].filter((c) => c.length > 0);
}

export function computeLayout(
  tree: MapTree,
  mode: MapMode,
  open: ReadonlySet<string>,
  focus: string | null,
): MapLayout {
  const isFocused = mode === 'levels' && focus !== null && tree.nodes.has(focus);
  const visible = mode === 'levels' ? new Set(isFocused ? [focus] : []) : open;
  const block = stack(tree, isFocused ? columnsAround(tree, focus) : tree.columnsOf(null), visible);

  const boxes = new Map<string, Box>();
  const place = (current: Block, left: number, top: number, depth: number) => {
    let x = left;
    for (const column of current.columns) {
      let y = top + (current.height - column.height) / 2;
      for (const { id, size } of column.items) {
        boxes.set(id, {
          x,
          y,
          width: column.width,
          height: size.height,
          depth,
          isOpen: Boolean(size.inner),
        });
        if (size.inner) place(size.inner, x + PADDING, y + HEADER, depth + 1);
        y += size.height + GAP_Y;
      }
      x += column.width + GAP_X;
    }
  };
  place(block, 0, 0, 0);
  return { boxes, width: block.width, height: block.height };
}
