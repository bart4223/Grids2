// Domänenkern: ohne DOM, ohne Dateisystem. Alle Befehle sind reine Funktionen Dokument -> Dokument.

export const MAX_COORD = 8191;
export const MAX_DISTANCE = 64;

export type Shape =
  | { id: number; kind: "line"; x1: number; y1: number; x2: number; y2: number }
  | { id: number; kind: "rect" | "square"; x: number; y: number; a: number; b: number }
  | { id: number; kind: "ellipse" | "circle"; x: number; y: number; rx: number; ry: number };

export type ShapeKind = Shape["kind"];

export interface Layer {
  readonly id: number;
  readonly name: string;
  readonly color: string; // #rrggbb
  readonly z: number;
  readonly pixels: ReadonlySet<number>;
  readonly shapes: readonly Shape[];
}

export interface Doc {
  readonly gridDistance: number;
  readonly gridColor: string;
  readonly showGrid: boolean;
  readonly layers: readonly Layer[];
  readonly activeId: number;
  readonly nextId: number;
}

export interface Selection {
  readonly pixels: ReadonlySet<number>;
  readonly shapes: ReadonlySet<number>;
}

export const emptySelection = (): Selection => ({ pixels: new Set(), shapes: new Set() });

export const key = (x: number, y: number): number => y * 16384 + x;
export const unkey = (k: number): [number, number] => [k % 16384, Math.floor(k / 16384)];
export const inRange = (x: number, y: number): boolean => x >= 0 && y >= 0 && x <= MAX_COORD && y <= MAX_COORD;
const clamp = (v: number): number => Math.max(0, Math.min(MAX_COORD, v));

const PALETTE = ["#c0392b", "#1f5fbf", "#2e7d32", "#e0a100", "#7b3fa0", "#00838f", "#d35400", "#333333"];

export function newDoc(): Doc {
  const layer: Layer = { id: 1, name: "Ebene 1", color: PALETTE[0], z: 1, pixels: new Set(), shapes: [] };
  return { gridDistance: 12, gridColor: "#d3d3d3", showGrid: true, layers: [layer], activeId: 1, nextId: 2 };
}

export const activeLayer = (d: Doc): Layer => d.layers.find((l) => l.id === d.activeId) ?? d.layers[0];
export const drawOrder = (d: Doc): Layer[] => [...d.layers].sort((a, b) => a.z - b.z);

function patchLayer(d: Doc, id: number, change: (l: Layer) => Layer): Doc {
  return { ...d, layers: d.layers.map((l) => (l.id === id ? change(l) : l)) };
}

export function addLayer(d: Doc): Doc {
  const z = Math.max(0, ...d.layers.map((l) => l.z)) + 1;
  const layer: Layer = {
    id: d.nextId, name: `Ebene ${d.nextId}`, color: PALETTE[d.layers.length % PALETTE.length],
    z, pixels: new Set(), shapes: [],
  };
  return { ...d, layers: [...d.layers, layer], activeId: layer.id, nextId: d.nextId + 1 };
}

export function removeLayer(d: Doc, id: number): Doc {
  if (d.layers.length < 2) return d;
  const layers = d.layers.filter((l) => l.id !== id);
  const activeId = d.activeId === id ? layers[layers.length - 1].id : d.activeId;
  return { ...d, layers, activeId };
}

export const clearLayer = (d: Doc, id: number): Doc =>
  patchLayer(d, id, (l) => ({ ...l, pixels: new Set(), shapes: [] }));

export const setLayerColor = (d: Doc, id: number, color: string): Doc => patchLayer(d, id, (l) => ({ ...l, color }));

/** Verschiebt eine Ebene in der Zeichenreihenfolge um einen Platz (+1 = nach oben). */
export function raiseLayer(d: Doc, id: number, step: 1 | -1): Doc {
  const order = drawOrder(d);
  const i = order.findIndex((l) => l.id === id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= order.length) return d;
  [order[i], order[j]] = [order[j], order[i]];
  const z = new Map(order.map((l, n) => [l.id, n + 1]));
  return { ...d, layers: d.layers.map((l) => ({ ...l, z: z.get(l.id)! })) };
}

export function paintCells(d: Doc, cells: Iterable<[number, number]>, erase = false): Doc {
  return patchLayer(d, d.activeId, (l) => {
    const pixels = new Set(l.pixels);
    for (const [x, y] of cells) {
      if (!inRange(x, y)) continue;
      if (erase) pixels.delete(key(x, y));
      else pixels.add(key(x, y));
    }
    return { ...l, pixels };
  });
}

/** Form, die beim Ziehen von (x0,y0) nach (x1,y1) entsteht. Start = Mittelpunkt, außer bei Linien. */
export function shapeFromDrag(kind: ShapeKind, id: number, x0: number, y0: number, x1: number, y1: number): Shape {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const m = Math.max(dx, dy);
  switch (kind) {
    case "line": return { id, kind, x1: x0, y1: y0, x2: x1, y2: y1 };
    case "rect": return { id, kind, x: x0, y: y0, a: 2 * dx, b: 2 * dy };
    case "square": return { id, kind, x: x0, y: y0, a: 2 * m, b: 2 * m };
    case "ellipse": return { id, kind, x: x0, y: y0, rx: dx, ry: dy };
    case "circle": return { id, kind, x: x0, y: y0, rx: m, ry: m };
  }
}

export function addShape(d: Doc, kind: ShapeKind, x0: number, y0: number, x1: number, y1: number): Doc {
  const shape = shapeFromDrag(kind, d.nextId, x0, y0, x1, y1);
  const next = patchLayer(d, d.activeId, (l) => ({ ...l, shapes: [...l.shapes, shape] }));
  return { ...next, nextId: d.nextId + 1 };
}

// Rasterung wie in Uniwork.Visuals.NGDisplayController.
export function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push([x0, y0]);
    if (x0 === x1 && y0 === y1) return out;
    const e2 = 2 * err;
    if (e2 > dy) { err += dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}

export function shapeCells(s: Shape): [number, number][] {
  if (s.kind === "line") return lineCells(s.x1, s.y1, s.x2, s.y2);
  if (s.kind === "rect" || s.kind === "square") {
    const l = s.x - Math.trunc(s.a / 2), t = s.y - Math.trunc(s.b / 2);
    const r = l + s.a, b = t + s.b;
    return [...lineCells(l, t, r, t), ...lineCells(r, t, r, b), ...lineCells(l, t, l, b), ...lineCells(l, b, r, b)];
  }
  const out: [number, number][] = [];
  const { x, y, rx, ry } = s as Extract<Shape, { rx: number }>;
  const quad = (a: number, b: number) => out.push([x + a, y + b], [x - a, y + b], [x - a, y - b], [x + a, y - b]);
  let dx = 0, dy = ry;
  const a2 = rx * rx, b2 = ry * ry;
  let err = b2 - (2 * ry - 1) * a2;
  do {
    quad(dx, dy);
    const e2 = 2 * err;
    if (e2 < (2 * dx + 1) * b2) { dx++; err += (2 * dx + 1) * b2; }
    if (e2 > -(2 * dy - 1) * a2) { dy--; err -= (2 * dy - 1) * a2; }
  } while (dy > 0);
  dx--;
  while (dx++ < rx) out.push([x + dx, y], [x - dx, y]);
  return out;
}

export interface Picture {
  x: number; y: number; width: number; height: number; // Ausschnitt in Rasterpunkten
  cells: { x: number; y: number; color: string }[];    // in Zeichenreihenfolge
}

/** Alles Gezeichnete, auf den belegten Bereich zugeschnitten. null, wenn das Dokument leer ist. */
export function picture(d: Doc): Picture | null {
  const cells: Picture["cells"] = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const add = (x: number, y: number, color: string) => {
    if (!inRange(x, y)) return;
    cells.push({ x, y, color });
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  };
  for (const l of drawOrder(d)) {
    for (const k of l.pixels) add(...unkey(k), l.color);
    for (const s of l.shapes) for (const [x, y] of shapeCells(s)) add(x, y, l.color);
  }
  if (!cells.length) return null;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1, cells };
}

/** Trefferprüfung: Pixel exakt, Formen an jeder gezeichneten Zelle oder am Mittelpunkt. */
export function hit(l: Layer, x: number, y: number): { pixel?: number; shape?: number } | null {
  for (let i = l.shapes.length - 1; i >= 0; i--) {
    const s = l.shapes[i];
    const centre = s.kind !== "line" && s.x === x && s.y === y;
    if (centre || shapeCells(s).some(([a, b]) => a === x && b === y)) return { shape: s.id };
  }
  return l.pixels.has(key(x, y)) ? { pixel: key(x, y) } : null;
}

export function selectAll(l: Layer): Selection {
  return { pixels: new Set(l.pixels), shapes: new Set(l.shapes.map((s) => s.id)) };
}

export function removeSelected(d: Doc, sel: Selection): Doc {
  return patchLayer(d, d.activeId, (l) => ({
    ...l,
    pixels: new Set([...l.pixels].filter((k) => !sel.pixels.has(k))),
    shapes: l.shapes.filter((s) => !sel.shapes.has(s.id)),
  }));
}

export function moveSelected(d: Doc, sel: Selection, dx: number, dy: number): { doc: Doc; selection: Selection } {
  const moved = new Set<number>();
  const doc = patchLayer(d, d.activeId, (l) => {
    const pixels = new Set([...l.pixels].filter((k) => !sel.pixels.has(k)));
    for (const k of sel.pixels) {
      const [x, y] = unkey(k);
      const n = key(clamp(x + dx), clamp(y + dy));
      pixels.add(n);
      moved.add(n);
    }
    const shapes = l.shapes.map((s): Shape => {
      if (!sel.shapes.has(s.id)) return s;
      return s.kind === "line"
        ? { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy }
        : { ...s, x: s.x + dx, y: s.y + dy };
    });
    return { ...l, pixels, shapes };
  });
  return { doc, selection: { pixels: moved, shapes: new Set(sel.shapes) } };
}

export class History {
  private past: Doc[] = [];
  private future: Doc[] = [];
  constructor(public present: Doc, private readonly limit = 200) {}
  commit(next: Doc, before: Doc = this.present): void {
    if (next === before) return;
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.present = next;
    this.future = [];
  }
  undo(): boolean {
    const d = this.past.pop();
    if (!d) return false;
    this.future.push(this.present);
    this.present = d;
    return true;
  }
  redo(): boolean {
    const d = this.future.pop();
    if (!d) return false;
    this.past.push(this.present);
    this.present = d;
    return true;
  }
}
