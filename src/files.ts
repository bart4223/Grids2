import { Doc, Layer, Shape, MAX_DISTANCE, inRange, key, unkey } from "./core";

// ---------- GDF (java.beans.XMLEncoder) ----------

/** Minimale DOM-Sicht, damit Tests ohne Browser laufen. */
export interface XNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<XNode>;
  getAttribute?(name: string): string | null;
}

const elements = (n: XNode): XNode[] => Array.from(n.childNodes).filter((c) => c.nodeType === 1);
const attr = (n: XNode, a: string): string => n.getAttribute?.(a) ?? "";

/** Wert einer Bean-Property: <void property="name"><wert/></void> */
function prop(obj: XNode, name: string): XNode | undefined {
  const v = elements(obj).find((e) => e.nodeName === "void" && attr(e, "property") === name);
  return v && elements(v)[0];
}
const text = (obj: XNode, name: string, fallback: string): string => prop(obj, name)?.textContent?.trim() ?? fallback;
/** XMLEncoder lässt Standardwerte weg, deshalb ist der Fallback Teil des Formats. */
const num = (obj: XNode, name: string, fallback = 0): number => Number(text(obj, name, String(fallback)));

const listItems = (list: XNode | undefined): XNode[] =>
  list ? elements(list).filter((e) => attr(e, "method") === "add").map((e) => elements(e)[0]).filter(Boolean) : [];

const javaColor = (s: string, fallback: string): string => {
  const m = /^0x([0-9a-f]{6})/i.exec(s);
  return m ? `#${m[1].toLowerCase()}` : fallback;
};

export interface ImportResult { doc: Doc; points: number; skipped: Record<string, number> }

export function readGdf(root: XNode): ImportResult {
  const grid = elements(root).find((e) => e.nodeName === "object" && attr(e, "class") === "Grids.XMLGrid");
  if (!grid) throw new Error("Das ist keine GDF-Datei: XMLGrid fehlt.");
  let id = 1;
  let points = 0;
  const skipped: Record<string, number> = {};
  const current = text(grid, "currentLayer", "");
  let activeId = 0;
  const layers: Layer[] = listItems(prop(grid, "layers")).map((o) => {
    const layerId = id++;
    const pixels = new Set<number>();
    for (const g of listItems(prop(o, "geometryObjects"))) {
      const cls = attr(g, "class").split(".").pop() || "unbekannt";
      const x = Math.round(num(g, "x")), y = Math.round(num(g, "y"));
      if (cls === "NGPoint2D" && inRange(x, y)) {
        pixels.add(key(x, y));
        points++;
      } else skipped[cls] = (skipped[cls] ?? 0) + 1;
    }
    const name = text(o, "name", `LAYER${layerId}`);
    if (name === current) activeId = layerId;
    return { id: layerId, name, color: javaColor(text(o, "objectColor", ""), "#000000"), z: num(o, "ZOrder"), pixels, shapes: [] };
  });
  if (!layers.length) throw new Error("Die GDF-Datei enthält keine Ebenen.");
  const doc: Doc = {
    gridDistance: Math.max(1, Math.min(MAX_DISTANCE, num(grid, "gridDistance", 10))),
    gridColor: javaColor(text(grid, "gridColor", ""), "#d3d3d3"),
    showGrid: true,
    layers,
    activeId: activeId || layers[0].id,
    nextId: id,
  };
  return { doc, points, skipped };
}

// ---------- eigenes JSON-Format ----------

export function toJson(d: Doc): string {
  return JSON.stringify({
    format: "grids", version: 1,
    gridDistance: d.gridDistance, gridColor: d.gridColor, showGrid: d.showGrid, activeId: d.activeId, nextId: d.nextId,
    layers: d.layers.map((l) => ({
      id: l.id, name: l.name, color: l.color, z: l.z,
      pixels: [...l.pixels].map(unkey), shapes: l.shapes,
    })),
  });
}

export function fromJson(src: string): Doc {
  const j = JSON.parse(src);
  if (j.format !== "grids" || j.version !== 1 || !Array.isArray(j.layers) || !j.layers.length)
    throw new Error("Das ist keine Grids-Datei.");
  return {
    gridDistance: j.gridDistance, gridColor: j.gridColor, showGrid: j.showGrid, activeId: j.activeId, nextId: j.nextId,
    layers: j.layers.map((l: any): Layer => ({
      id: l.id, name: String(l.name), color: String(l.color), z: l.z,
      pixels: new Set((l.pixels as [number, number][]).map(([x, y]) => key(x, y))),
      shapes: l.shapes as Shape[],
    })),
  };
}
