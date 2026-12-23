import { z } from 'zod';

export const MapLensSchema = z.enum(['access', 'security', 'data', 'deploy']);
export const MapNodeStateSchema = z.enum(['ok', 'warning', 'off', 'external']);

export const MapNodeSchema = z.object({
  id: z.string(),
  parent: z.string().nullable(),
  column: z.number().int().nonnegative(),
  name: z.string(),
  summary: z.string(),
  state: MapNodeStateSchema,
  route: z.string().nullable(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  warning: z.string().nullable(),
  external: z.boolean(),
  isProject: z.boolean(),
  isPod: z.boolean(),
});

export const MapEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string(),
  lenses: z.array(MapLensSchema),
  confirmed: z.boolean(),
  evidence: z.string(),
  active: z.boolean(),
  what: z.string(),
  how: z.string(),
  ifStops: z.string(),
});

export const MapFindingSchema = z.object({
  lens: MapLensSchema,
  title: z.string(),
  detail: z.string(),
});

export const SystemMapSchema = z.object({
  generatedAt: z.string(),
  nodes: z.array(MapNodeSchema),
  edges: z.array(MapEdgeSchema),
  findings: z.array(MapFindingSchema),
  unavailable: z.array(z.string()),
});

export type MapLens = z.infer<typeof MapLensSchema>;
export type MapNodeState = z.infer<typeof MapNodeStateSchema>;
export type MapNode = z.infer<typeof MapNodeSchema>;
export type MapEdge = z.infer<typeof MapEdgeSchema>;
export type MapFinding = z.infer<typeof MapFindingSchema>;
export type SystemMap = z.infer<typeof SystemMapSchema>;
