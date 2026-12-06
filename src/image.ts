// Bildimport, Farbreduktion, MegaPixel (Verpixelung) und Analyse. Reine Funktionen, kein DOM.
import { Doc, Layer, MAX_COORD, MAX_DISTANCE, inRange, key, shapeCells, unkey } from "./core";

export interface RGBA { width: number; height: number; data: ArrayLike<number> }

export const MAX_IMPORT_LAYERS = 256;
export const MAX_IMPORT_PIXELS = 2_000_000;
export const MAX_PIXELATE_CELLS = 6_000_000;

const hex = (rgb: number): string => "#" + rgb.toString(16).padStart(6, "0");
const unhex = (c: string): number => parseInt(c.slice(1), 16);

// ---------- Octree (Port von Uniwork NGColorOctree) ----------

interface Node {
  count: number; r: number; g: number; b: number;
  kids: (Node | null)[]; nk: number; parent: Node | null; order: number;
}

/**
 * Wie in der Java-Version: Blätter sind exakte Farben, beim Reduzieren wird der Knoten mit den
 * wenigsten Pixeln unter lauter Blättern zu einem Blatt mit gewichtetem Mittel zusammengefasst.
 * Statt bei jedem Schritt den ganzen Baum zu durchsuchen, hält ein Heap die Kandidaten bereit.
 */
export class ColorOctree {
  private seq = 0;
  private root = this.node(null);
  leaves = 0;

  private node(parent: Node | null, r = 0, g = 0, b = 0): Node {
    return { count: 0, r, g, b, kids: new Array(8).fill(null), nk: 0, parent, order: this.seq++ };
  }

  add(r: number, g: number, b: number, count = 1): void {
    let n = this.root;
    for (let i = 7; i >= 0; i--) {
      const bit = 1 << i;
      const idx = (r & bit ? 4 : 0) | (g & bit ? 2 : 0) | (b & bit ? 1 : 0);
      let c = n.kids[idx];
      if (!c) {
        c = i === 0 ? this.node(n, r, g, b) : this.node(n);
        n.kids[idx] = c;
        n.nk++;
        if (i === 0) this.leaves++;
      }
      if (i === 0) c.count += count;
      n = c;
    }
  }

  private static complete = (n: Node): number => n.kids.reduce((s, k) => s + (k ? k.count : 0), 0);
  private static onlyLeaves = (n: Node): boolean => n.nk > 0 && n.kids.every((k) => !k || k.nk === 0);

  quantize(target: number): void {
    const heap: { n: Node; weight: number }[] = [];
    const less = (a: { n: Node; weight: number }, b: { n: Node; weight: number }) =>
      a.weight < b.weight || (a.weight === b.weight && a.n.order < b.n.order);
    const push = (n: Node) => {
      const e = { n, weight: ColorOctree.complete(n) };
      heap.push(e);
      for (let i = heap.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (!less(heap[i], heap[p])) break;
        [heap[i], heap[p]] = [heap[p], heap[i]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && less(heap[l], heap[m])) m = l;
          if (r < heap.length && less(heap[r], heap[m])) m = r;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    };
    const stack = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.nk === 0) continue;
      if (ColorOctree.onlyLeaves(n)) push(n);
      else for (const k of n.kids) if (k) stack.push(k);
    }
    while (this.leaves > target && heap.length) {
      const n = pop().n;
      for (let i = 0; i < 8; i++) {
        const c = n.kids[i];
        if (!c) continue;
        const total = n.count + c.count;
        n.r = Math.floor((n.r * n.count + c.r * c.count) / total);
        n.g = Math.floor((n.g * n.count + c.g * c.count) / total);
        n.b = Math.floor((n.b * n.count + c.b * c.count) / total);
        n.count = total;
        n.kids[i] = null;
        n.nk--;
        this.leaves--;
      }
      this.leaves++;
      const p = n.parent;
      if (p && ColorOctree.onlyLeaves(p)) push(p);
    }
  }

  /** Farbe des Blattes, in dem diese Farbe nach der Reduktion landet (rgb als 0xRRGGBB). */
  colorOf(r: number, g: number, b: number): number {
    let n = this.root;
    for (let i = 7; i >= 0; i--) {
      const bit = 1 << i;
      const c = n.kids[(r & bit ? 4 : 0) | (g & bit ? 2 : 0) | (b & bit ? 1 : 0)];
      if (c) {
        n = c;
        if (n.nk === 0) break;
      }
    }
    return (n.r << 16) | (n.g << 8) | n.b;
  }
}

// ---------- Bildimport ----------

/** Zählt die verschiedenen Farben; vollständig transparente Pixel zählen nicht. */
function distinct(img: RGBA): Map<number, number> {
  const m = new Map<number, number>();
  const d = img.data, n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] === 0) continue;
    const rgb = (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2];
    m.set(rgb, (m.get(rgb) ?? 0) + 1);
  }
  return m;
}

export const countColors = (img: RGBA): number => distinct(img).size;

export interface ImageImport { doc: Doc; width: number; height: number; colors: number; layers: number }

/** Jede Farbe wird eine Ebene, jeder Pixel ein Punkt. colors > 0 reduziert vorher per Octree. */
export function importImage(img: RGBA, colors: number): ImageImport {
  if (img.width > MAX_COORD + 1 || img.height > MAX_COORD + 1) throw new Error(`Das Bild ist größer als ${MAX_COORD + 1} Punkte.`);
  const counts = distinct(img);
  if (!counts.size) throw new Error("Das Bild enthält keine sichtbaren Pixel.");
  const map = new Map<number, number>();
  if (colors > 0 && counts.size > colors) {
    const tree = new ColorOctree();
    for (const [rgb, n] of counts) tree.add(rgb >> 16, (rgb >> 8) & 255, rgb & 255, n);
    tree.quantize(colors);
    for (const rgb of counts.keys()) map.set(rgb, tree.colorOf(rgb >> 16, (rgb >> 8) & 255, rgb & 255));
  } else for (const rgb of counts.keys()) map.set(rgb, rgb);
  const used = new Set(map.values()).size;
  if (used > MAX_IMPORT_LAYERS)
    throw new Error(`Das Bild hat ${used} Farben. Bitte auf höchstens ${MAX_IMPORT_LAYERS} reduzieren.`);

  const byColor = new Map<number, Set<number>>();
  const d = img.data;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (d[i + 3] === 0) continue;
      const color = map.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])!;
      let set = byColor.get(color);
      if (!set) byColor.set(color, (set = new Set()));
      set.add(key(x, y));
    }
  }
  const layers: Layer[] = [...byColor].map(([color, pixels], n) => ({
    id: n + 1, name: `Ebene ${n + 1}`, color: hex(color), z: n + 1, pixels, shapes: [],
  }));
  const side = Math.max(img.width, img.height);
  const doc: Doc = {
    gridDistance: Math.max(1, Math.min(12, Math.floor(600 / side))),
    gridColor: "#d3d3d3", showGrid: false, layers, activeId: layers[0].id, nextId: layers.length + 1,
  };
  return { doc, width: img.width, height: img.height, colors: counts.size, layers: layers.length };
}

// ---------- MegaPixel ----------

export interface Block { layerId: number; count: number }

export const blockKey = (bx: number, by: number): number => by * 65536 + bx;
export const blockOf = (k: number): [number, number] => [k % 65536, Math.floor(k / 65536)];

/** Alle belegten Zellen einer Ebene: Punkte und gerasterte Formen. */
function cellsOf(l: Layer): Iterable<number> {
  if (!l.shapes.length) return l.pixels;
  const all = new Set(l.pixels);
  for (const s of l.shapes) for (const [x, y] of shapeCells(s)) if (inRange(x, y)) all.add(key(x, y));
  return all;
}

/** Dominante Ebene je Block aus n × n Rasterpunkten. Bei Gleichstand gewinnt die frühere Ebene. */
export function megaBlocks(d: Doc, n: number): Map<number, Block> {
  const best = new Map<number, Block>();
  for (const l of d.layers) {
    const counts = new Map<number, number>();
    for (const k of cellsOf(l)) {
      const [x, y] = unkey(k);
      const b = blockKey(Math.floor(x / n), Math.floor(y / n));
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    for (const [b, count] of counts) {
      const cur = best.get(b);
      if (!cur || count > cur.count) best.set(b, { layerId: l.id, count });
    }
  }
  return best;
}

/**
 * Verpixelung als neues Dokument. "fill": jeder Block wird in der Farbe seiner dominanten Ebene
 * gefüllt. "point": ein Punkt je Block, das Bild wird dadurch n-mal kleiner.
 */
export function pixelate(d: Doc, n: number, mode: "fill" | "point", blocks = megaBlocks(d, n)): Doc {
  if (mode === "fill" && blocks.size * n * n > MAX_PIXELATE_CELLS) throw new Error("Das Ergebnis wäre zu groß. Bitte größere Blöcke wählen.");
  const sets = new Map<number, Set<number>>();
  for (const [b, { layerId }] of blocks) {
    const [bx, by] = blockOf(b);
    let set = sets.get(layerId);
    if (!set) sets.set(layerId, (set = new Set()));
    if (mode === "point") set.add(key(bx, by));
    else for (let y = by * n; y < by * n + n; y++) for (let x = bx * n; x < bx * n + n; x++) if (inRange(x, y)) set.add(key(x, y));
  }
  let layers: Layer[] = d.layers.map((l) => ({ ...l, pixels: sets.get(l.id) ?? new Set(), shapes: [] }));
  const kept = layers.filter((l) => l.pixels.size);
  if (kept.length) layers = kept;
  return {
    ...d,
    layers,
    activeId: layers.some((l) => l.id === d.activeId) ? d.activeId : layers[0].id,
    gridDistance: mode === "point" ? Math.min(MAX_DISTANCE, d.gridDistance * n) : d.gridDistance,
  };
}

// ---------- Analyse ----------

export interface AnalysisRow { layer: Layer; count: number; coords: [number, number][] }
export interface Analysis { size: number; rows: AnalysisRow[]; total: number; blocksX: number; blocksY: number }

const brightness = (color: string): number => {
  const v = unhex(color);
  return Math.max(v >> 16, (v >> 8) & 255, v & 255) / 255;
};

/** Wie GridAnalyzer: je Ebene Anzahl und Lage (ab 1) der Blöcke, in denen sie dominiert; hellste Ebene zuerst. */
export function analyze(d: Doc, n: number): Analysis {
  const blocks = megaBlocks(d, n);
  const rows: AnalysisRow[] = d.layers.map((layer) => ({ layer, count: 0, coords: [] }));
  const byId = new Map(rows.map((r) => [r.layer.id, r]));
  let blocksX = 0, blocksY = 0;
  const ordered = [...blocks].sort(([a], [b]) => a - b);
  for (const [k, { layerId }] of ordered) {
    const [bx, by] = blockOf(k);
    blocksX = Math.max(blocksX, bx + 1);
    blocksY = Math.max(blocksY, by + 1);
    const row = byId.get(layerId)!;
    row.count++;
    row.coords.push([bx + 1, by + 1]);
  }
  rows.sort((a, b) => brightness(b.layer.color) - brightness(a.layer.color));
  return { size: n, rows, total: blocks.size, blocksX, blocksY };
}

export function analysisText(d: Doc, a: Analysis): string {
  const out = ["Grids Analyse", `Ebenen=${d.layers.length}`, `Rasterabstand=${d.gridDistance}`, "MegaPixel", `Blockgröße=${a.size}`];
  for (const r of a.rows) {
    out.push(`Ebene ${r.layer.name}`, `Farbe=${r.layer.color}`, `Anzahl=${r.count}`, `Koordinaten=${r.coords.map(([x, y]) => `${x}/${y}`).join(";")}`);
  }
  out.push(`Gesamt=${a.total}`);
  return out.join("\n") + "\n";
}
