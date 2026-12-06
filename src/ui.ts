import * as c from "./core";
import { fromJson, readGdf, toJson, XNode } from "./files";
import * as im from "./image";
import * as sc from "./script";

declare const claude: any;

type Tool = "select" | "point" | c.ShapeKind;

interface Win {
  title: string;
  history: c.History;
  selection: c.Selection;
  ox: number; // Bildschirmversatz in px
  oy: number;
  dirty: boolean;
  mega: { show: boolean; size: number; grid: boolean; labels: boolean };
  megaCache?: { layers: readonly c.Layer[]; size: number; blocks: Map<number, im.Block> };
  off?: HTMLCanvasElement;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const desk = $("desk");
const wins: Win[] = [];
let active: Win | null = null;
let tool: Tool = "point";
let counter = 0;
let zTop = 1;

const say = (msg: string) => { $("status").textContent = msg; };

// ---------- Zeichnen ----------

/** Ausgangslage: 0,0 liegt wieder links oben, der Zoom bleibt. */
function resetView(): void {
  if (!active) return;
  active.ox = 0;
  active.oy = 0;
  render(active);
  say("Ansicht zurück auf 0, 0.");
}

function parseHex(color: string): [number, number, number] {
  const v = parseInt(color.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}

/** Bei kleinem Raster (bis 4 px) werden Zellen direkt in einen Pixelpuffer geschrieben: viel schneller als fillRect. */
function drawFast(w: Win, g: CanvasRenderingContext2D, W: number, H: number): void {
  const d = w.history.present, p = d.gridDistance;
  const off = (w.off ??= document.createElement("canvas"));
  off.width = W;
  off.height = H;
  const octx = off.getContext("2d")!;
  const img = octx.createImageData(W, H);
  const buf = new Uint32Array(img.data.buffer);
  buf.fill(0xffffffff);
  const ox = Math.round(w.ox), oy = Math.round(w.oy);
  for (const l of c.drawOrder(d)) {
    const [r, gr, b] = parseHex(l.color);
    const abgr = (0xff000000 | (b << 16) | (gr << 8) | r) >>> 0;
    const put = (x: number, y: number) => {
      const sx = x * p - ox, sy = y * p - oy;
      if (sx + p <= 0 || sy + p <= 0 || sx >= W || sy >= H) return;
      const x0 = Math.max(0, sx), x1 = Math.min(W, sx + p), y1 = Math.min(H, sy + p);
      for (let yy = Math.max(0, sy); yy < y1; yy++) buf.fill(abgr, yy * W + x0, yy * W + x1);
    };
    for (const k of l.pixels) put(...c.unkey(k));
    for (const sh of l.shapes) for (const [x, y] of c.shapeCells(sh)) put(x, y);
  }
  octx.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(off, 0, 0, W, H);
}

/** MegaPixel-Ansicht: jeder Block in der Farbe seiner dominanten Ebene, dazu Blockraster und Ebenen-Nummer. */
function drawMega(w: Win, g: CanvasRenderingContext2D, W: number, H: number): void {
  const d = w.history.present, n = w.mega.size, bs = n * d.gridDistance;
  if (!w.megaCache || w.megaCache.layers !== d.layers || w.megaCache.size !== n)
    w.megaCache = { layers: d.layers, size: n, blocks: im.megaBlocks(d, n) };
  const byId = new Map(d.layers.map((l) => [l.id, l]));
  const bx0 = Math.floor(w.ox / bs), by0 = Math.floor(w.oy / bs);
  const bx1 = Math.ceil((w.ox + W) / bs), by1 = Math.ceil((w.oy + H) / bs);
  g.font = "11px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let by = by0; by < by1; by++) {
    for (let bx = bx0; bx < bx1; bx++) {
      const blk = w.megaCache.blocks.get(im.blockKey(bx, by));
      const l = blk && byId.get(blk.layerId);
      if (!l) continue;
      const sx = bx * bs - w.ox, sy = by * bs - w.oy;
      g.fillStyle = l.color;
      g.fillRect(sx, sy, bs, bs);
      if (w.mega.labels && bs >= 18) {
        const [r, gr, b] = parseHex(l.color);
        g.fillStyle = `rgb(${255 - r},${255 - gr},${255 - b})`;
        g.fillText(String(l.id), sx + bs / 2, sy + bs / 2);
      }
    }
  }
  if (!w.mega.grid) return;
  g.strokeStyle = "rgba(0,0,0,.5)";
  g.lineWidth = 1;
  g.beginPath();
  for (let bx = bx0; bx <= bx1; bx++) { const x = Math.round(bx * bs - w.ox) + 0.5; g.moveTo(x, 0); g.lineTo(x, H); }
  for (let by = by0; by <= by1; by++) { const y = Math.round(by * bs - w.oy) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
}

function render(w: Win): void {
  const d = w.history.present, p = d.gridDistance, cv = w.canvas;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (W <= 0 || H <= 0) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  const g = cv.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, H);

  const cell = (x: number, y: number, color: string, selected: boolean) => {
    const sx = x * p - w.ox, sy = y * p - w.oy;
    if (sx + p < 0 || sy + p < 0 || sx > W || sy > H) return;
    g.fillStyle = color;
    g.fillRect(sx, sy, p, p);
    if (selected) {
      g.strokeStyle = "#ff00ff";
      g.lineWidth = Math.min(2, p / 3);
      g.strokeRect(sx, sy, p, p);
    }
  };
  if (p <= 4) {
    drawFast(w, g, W, H);
    const l = c.activeLayer(d);
    for (const k of w.selection.pixels) cell(...c.unkey(k), l.color, true);
    for (const s of l.shapes) if (w.selection.shapes.has(s.id)) for (const [x, y] of c.shapeCells(s)) cell(x, y, l.color, true);
  } else {
    for (const l of c.drawOrder(d)) {
      const isActive = l.id === d.activeId;
      for (const k of l.pixels) {
        const [x, y] = c.unkey(k);
        cell(x, y, l.color, isActive && w.selection.pixels.has(k));
      }
      for (const s of l.shapes) {
        const sel = isActive && w.selection.shapes.has(s.id);
        for (const [x, y] of c.shapeCells(s)) cell(x, y, l.color, sel);
        if (sel && s.kind !== "line") cell(s.x, s.y, l.color, true);
      }
    }
  }
  if (d.showGrid && p >= 4) {
    g.strokeStyle = d.gridColor;
    g.lineWidth = 1;
    g.beginPath();
    for (let x = -(w.ox % p); x <= W; x += p) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, H); }
    for (let y = -(w.oy % p); y <= H; y += p) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(W, Math.round(y) + 0.5); }
    g.stroke();
  }
  if (w.mega.show || pix?.w === w) drawMega(w, g, W, H);
}

function refresh(): void {
  for (const w of wins) {
    w.el.classList.toggle("active", w === active);
    w.el.querySelector(".title")!.textContent = (w.dirty ? "• " : "") + w.title;
    render(w);
  }
  const list = $("layers");
  list.textContent = "";
  if (!$("pngPanel").hidden) updatePngPanel();
  if (!active) return;
  const d = active.history.present;
  for (const l of c.drawOrder(d).reverse()) {
    const row = document.createElement("div");
    row.className = "layer" + (l.id === d.activeId ? " on" : "");
    const color = document.createElement("input");
    color.type = "color";
    color.value = l.color;
    color.id = `color-${l.id}`;
    color.title = "Farbe der Ebene";
    color.onchange = () => apply((doc) => c.setLayerColor(doc, l.id, color.value));
    const name = document.createElement("button");
    name.textContent = l.name;
    name.onclick = () => activate(l.id);
    const count = document.createElement("span");
    count.textContent = String(l.pixels.size + l.shapes.length);
    row.append(color, name, count);
    list.append(row);
  }
  $<HTMLInputElement>("mega").checked = active.mega.show;
  $<HTMLInputElement>("megaSize").value = String(active.mega.size);
  $<HTMLInputElement>("zoom").value = String(d.gridDistance);
  $("zoomValue").textContent = `${d.gridDistance} px`;
  $<HTMLInputElement>("showGrid").checked = d.showGrid;
}

/** Ändert das Dokument des aktiven Fensters als einen Undo-Schritt. */
function apply(command: (d: c.Doc) => c.Doc): void {
  if (!active) return;
  const before = active.history.present;
  const next = command(before);
  active.history.commit(next);
  if (next !== before) active.dirty = true;
  refresh();
}

/** Ansichtseinstellungen und aktive Ebene erzeugen keinen Undo-Schritt. */
function view(patch: Partial<c.Doc>): void {
  if (!active) return;
  active.history.present = { ...active.history.present, ...patch };
  refresh();
}

function activate(layerId: number): void {
  if (!active) return;
  active.selection = c.emptySelection();
  view({ activeId: layerId });
}

function zoomTo(w: Win, distance: number, cx = w.canvas.clientWidth / 2, cy = w.canvas.clientHeight / 2): void {
  const old = w.history.present.gridDistance;
  const next = Math.max(1, Math.min(c.MAX_DISTANCE, Math.round(distance)));
  w.ox = Math.max(0, ((w.ox + cx) / old) * next - cx);
  w.oy = Math.max(0, ((w.oy + cy) / old) * next - cy);
  w.history.present = { ...w.history.present, gridDistance: next };
  refresh();
}

// ---------- Maus ----------

function wire(w: Win): void {
  const cv = w.canvas;
  const at = (e: MouseEvent): [number, number] => {
    const r = cv.getBoundingClientRect(), p = w.history.present.gridDistance;
    return [Math.floor((e.clientX - r.left + w.ox) / p), Math.floor((e.clientY - r.top + w.oy) / p)];
  };
  cv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    cv.setPointerCapture(e.pointerId);
    const before = w.history.present;
    const [x0, y0] = at(e);
    let last: [number, number] = [x0, y0];
    let move: (x: number, y: number) => void = () => {};

    if (tool === "point") {
      const erase = c.activeLayer(before).pixels.has(c.key(x0, y0));
      w.history.present = c.paintCells(before, [[x0, y0]], erase);
      move = (x, y) => { w.history.present = c.paintCells(w.history.present, c.lineCells(last[0], last[1], x, y), erase); };
    } else if (tool === "select") {
      let found = c.hit(c.activeLayer(before), x0, y0);
      if (!found) {
        const other = c.drawOrder(before).reverse().find((l) => c.hit(l, x0, y0));
        if (other) {
          w.history.present = { ...before, activeId: other.id };
          w.selection = c.emptySelection();
          found = c.hit(other, x0, y0);
        }
      }
      const has = !!found && (found.shape !== undefined ? w.selection.shapes.has(found.shape) : w.selection.pixels.has(found.pixel!));
      if (!e.shiftKey && !has) w.selection = c.emptySelection();
      if (found) {
        const pixels = new Set(w.selection.pixels), shapes = new Set(w.selection.shapes);
        const set = found.shape !== undefined ? shapes : pixels;
        const id = (found.shape ?? found.pixel)!;
        if (e.shiftKey && has) set.delete(id); else set.add(id);
        w.selection = { pixels, shapes };
      }
      const start = w.history.present, sel = w.selection;
      if (found && !(e.shiftKey && has)) {
        move = (x, y) => {
          if (x === x0 && y === y0) { w.history.present = start; w.selection = sel; return; }
          const r = c.moveSelected(start, sel, x - x0, y - y0);
          w.history.present = r.doc;
          w.selection = r.selection;
        };
      }
    } else {
      const kind = tool;
      w.history.present = c.addShape(before, kind, x0, y0, x0, y0);
      move = (x, y) => { w.history.present = c.addShape(before, kind, x0, y0, x, y); };
    }
    refresh();

    const onMove = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      if (x === last[0] && y === last[1]) return;
      move(x, y);
      last = [x, y];
      say(`Position ${x}, ${y}`);
      render(w);
    };
    const onUp = () => {
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerup", onUp);
      cv.removeEventListener("pointercancel", onUp);
      const after = w.history.present;
      const changed = after.layers.some((l, i) => l !== before.layers[i] && (tool !== "select" || last[0] !== x0 || last[1] !== y0));
      if (changed) {
        w.history.present = before;
        w.history.commit(after);
        w.dirty = true;
      }
      refresh();
    };
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointercancel", onUp);
  });
  cv.addEventListener("pointermove", (e) => { const [x, y] = at(e); say(`Position ${x}, ${y}`); });
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const r = cv.getBoundingClientRect();
      const d = w.history.present.gridDistance;
      zoomTo(w, d + (e.deltaY < 0 ? 1 : -1) * Math.max(1, Math.round(d / 10)), e.clientX - r.left, e.clientY - r.top);
    } else {
      w.ox = Math.max(0, w.ox + e.deltaX);
      w.oy = Math.max(0, w.oy + e.deltaY);
      render(w);
    }
  }, { passive: false });
}

// ---------- Grid-Fenster ----------

function focus(w: Win): void {
  if (active === w) return;
  active = w;
  w.el.style.zIndex = String(++zTop);
  refresh();
}

function openWindow(doc: c.Doc, title?: string): Win {
  counter++;
  const el = document.createElement("section");
  el.className = "win";
  el.innerHTML = `<header><span class="title"></span><button class="close" aria-label="Fenster schließen">×</button></header><canvas></canvas>`;
  const n = wins.length % 6;
  const width = Math.max(260, Math.min(720, desk.clientWidth - 60));
  const height = Math.max(240, Math.min(560, desk.clientHeight - 60));
  Object.assign(el.style, { left: `${12 + n * 28}px`, top: `${12 + n * 28}px`, width: `${width}px`, height: `${height}px`, zIndex: String(++zTop) });
  desk.append(el);
  const w: Win = { title: title ?? `Grid ${counter}`, history: new c.History(doc), selection: c.emptySelection(), ox: 0, oy: 0, dirty: false, mega: { show: false, size: 20, grid: true, labels: true }, el, canvas: el.querySelector("canvas")! };
  wins.push(w);
  wire(w);
  el.addEventListener("pointerdown", () => focus(w), true);
  const header = el.querySelector("header")!;
  header.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    header.setPointerCapture(e.pointerId);
    const sx = e.clientX - el.offsetLeft, sy = e.clientY - el.offsetTop;
    const onMove = (ev: PointerEvent) => {
      el.style.left = `${Math.max(0, Math.min(desk.clientWidth - 80, ev.clientX - sx))}px`;
      el.style.top = `${Math.max(0, Math.min(desk.clientHeight - 32, ev.clientY - sy))}px`;
    };
    header.addEventListener("pointermove", onMove);
    header.addEventListener("pointerup", () => header.removeEventListener("pointermove", onMove), { once: true });
  });
  const close = el.querySelector<HTMLButtonElement>(".close")!;
  close.onclick = () => {
    // confirm() ist in Artefakten gesperrt: zweiter Klick bestätigt.
    if (w.dirty && !close.dataset.armed) {
      close.dataset.armed = "1";
      close.textContent = "Verwerfen?";
      setTimeout(() => { delete close.dataset.armed; close.textContent = "×"; }, 3000);
      return;
    }
    el.remove();
    wins.splice(wins.indexOf(w), 1);
    if (active === w) active = wins[wins.length - 1] ?? null;
    refresh();
  };
  new ResizeObserver(() => render(w)).observe(w.canvas);
  active = w;
  refresh();
  return w;
}

// ---------- Dateien ----------

async function openFile(file: File): Promise<void> {
  if (/\.asf$/i.test(file.name)) { void runScriptFile(file); return; }
  if (file.type.startsWith("image/") || /\.(png|jpe?g|gif|bmp|webp)$/i.test(file.name)) return openImage(file);
  try {
    const src = await file.text();
    const title = file.name.replace(/\.(gdf|json)$/i, "").replace(/\.grids$/i, "");
    if (/\.gdf$/i.test(file.name)) {
      const xml = new DOMParser().parseFromString(src, "text/xml");
      if (xml.querySelector("parsererror")) throw new Error("Die Datei ist kein gültiges XML.");
      const r = readGdf(xml.documentElement as unknown as XNode);
      openWindow(r.doc, title);
      const skipped = Object.entries(r.skipped).map(([k, n]) => `${n} × ${k}`).join(", ");
      say(`${r.points} Punkte und ${r.shapes} Formen in ${r.doc.layers.length} Ebenen geladen.` + (skipped ? ` Noch nicht unterstützt und ausgelassen: ${skipped}.` : ""));
    } else {
      openWindow(fromJson(src), title);
      say(`${file.name} geladen.`);
    }
  } catch (err) {
    say(`${file.name} konnte nicht geöffnet werden. ${(err as Error).message}`);
  }
}

let downloads: any = null;

const baseName = (w: Win) => w.title.replace(/[^\p{L}\p{N} ._-]/gu, "_");

/** Speichert über Claude, außerhalb von Claude als gewöhnlicher Download. */
async function offer(filename: string, data: Blob): Promise<boolean> {
  try {
    if (downloads) await downloads.save({ filename, data });
    else if (!(window as any).claude) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(data);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } else throw new Error("Speichern steht in dieser Ansicht nicht zur Verfügung.");
    say(`${filename} gespeichert.`);
    return true;
  } catch (err) {
    say(`Nicht gespeichert. ${(err as Error).message ?? ""}`);
    return false;
  }
}

async function save(): Promise<void> {
  if (!active) return;
  const w = active;
  const data = new Blob([toJson(w.history.present)], { type: "application/json" });
  if (await offer(`${baseName(w)}.grids.json`, data)) {
    w.dirty = false;
    refresh();
  }
}

// ---------- PNG-Export ----------

const MAX_SIDE = 8192, MAX_AREA = 40_000_000;

function pngSize(): { pic: c.Picture; scale: number; width: number; height: number; ok: boolean } | null {
  const pic = active && c.picture(active.history.present);
  if (!pic) return null;
  const scale = Number($<HTMLSelectElement>("pngScale").value);
  const width = pic.width * scale, height = pic.height * scale;
  return { pic, scale, width, height, ok: width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_AREA };
}

function updatePngPanel(): void {
  const s = pngSize();
  $("pngInfo").textContent = !s ? "Das Grid ist leer." : `${s.width} × ${s.height} px` + (s.ok ? "" : " ist zu groß.");
  $<HTMLButtonElement>("pngSave").disabled = !s?.ok;
}

async function exportPng(): Promise<void> {
  const s = pngSize(), w = active;
  if (!s || !s.ok || !w) return;
  const withGrid = $<HTMLInputElement>("pngGrid").checked;
  const cv = document.createElement("canvas");
  cv.width = s.width;
  cv.height = s.height;
  const g = cv.getContext("2d")!;
  // Wie in der Java-Version: ohne Raster transparent, mit Raster weißer Grund.
  if (withGrid) { g.fillStyle = "#ffffff"; g.fillRect(0, 0, s.width, s.height); }
  for (const cell of s.pic.cells) {
    g.fillStyle = cell.color;
    g.fillRect((cell.x - s.pic.x) * s.scale, (cell.y - s.pic.y) * s.scale, s.scale, s.scale);
  }
  if (withGrid && s.scale >= 4) {
    g.fillStyle = w.history.present.gridColor;
    for (let x = 0; x < s.width; x += s.scale) g.fillRect(x, 0, 1, s.height);
    for (let y = 0; y < s.height; y += s.scale) g.fillRect(0, y, s.width, 1);
  }
  const blob = await new Promise<Blob | null>((done) => cv.toBlob(done, "image/png"));
  if (!blob) { say("Das Bild konnte nicht erzeugt werden."); return; }
  $("pngPanel").hidden = true;
  await offer(`${baseName(w)}.png`, blob);
}

// ---------- Panels ----------

const PANELS = ["pngPanel", "imgPanel", "anaPanel", "pixPanel"];
function showPanel(id: string | null): void {
  if (id !== "pixPanel") endPixPreview(false);
  if (id !== "imgPanel") abortScriptImage();
  for (const p of PANELS) $(p).hidden = p !== id;
  if (id) $(id).style.top = `${document.querySelector("nav")!.getBoundingClientRect().bottom + 8}px`;
  if (id === "pngPanel") updatePngPanel();
}

// ---------- Bildimport ----------

interface Pending { name: string; bitmap: ImageBitmap; data: ImageData | null; side: number }
let pending: Pending | null = null;
const SIDES = [4096, 2048, 1024, 512, 256, 128, 64];

function sizeFor(b: ImageBitmap, side: number): [number, number] {
  const k = Math.min(1, side / Math.max(b.width, b.height));
  return [Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))];
}

async function openImage(file: File): Promise<void> {
  try {
    const bitmap = await createImageBitmap(file);
    pending = { name: file.name.replace(/\.[^.]+$/, ""), bitmap, data: null, side: 0 };
    const max = Math.max(bitmap.width, bitmap.height);
    const fits = (side: number) => { const [w, h] = sizeFor(bitmap, side); return w * h <= im.MAX_IMPORT_PIXELS && Math.max(w, h) <= c.MAX_COORD + 1; };
    const sides = [max, ...SIDES.filter((s) => s < max)].filter(fits);
    if (!sides.length) throw new Error("Das Bild ist zu groß.");
    const sel = $<HTMLSelectElement>("imgSide");
    sel.textContent = "";
    for (const s of sides) {
      const o = document.createElement("option");
      o.value = String(s);
      o.textContent = s === max ? `Original (${bitmap.width} × ${bitmap.height})` : `${s} Punkte`;
      sel.append(o);
    }
    sel.value = String(sides.find((s) => s <= 1024) ?? sides[sides.length - 1]);
    $("imgName").textContent = file.name;
    showPanel("imgPanel");
    updateImgPanel();
  } catch (err) {
    say(`${file.name} konnte nicht geöffnet werden. ${(err as Error).message}`);
  }
}

function updateImgPanel(): void {
  if (!pending) return;
  const side = Number($<HTMLSelectElement>("imgSide").value);
  if (pending.side !== side) {
    const [w, h] = sizeFor(pending.bitmap, side);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.drawImage(pending.bitmap, 0, 0, w, h);
    pending.data = g.getImageData(0, 0, w, h);
    pending.side = side;
  }
  const data = pending.data!;
  const colors = Math.max(0, Math.min(im.MAX_IMPORT_LAYERS, Math.floor(Number($<HTMLInputElement>("imgColors").value) || 0)));
  const n = im.countColors(data);
  const layers = colors > 0 ? Math.min(n, colors) : n;
  const ok = n > 0 && layers <= im.MAX_IMPORT_LAYERS;
  $("imgInfo").textContent = `${data.width} × ${data.height} Punkte, ${n} Farben` +
    (ok ? ` → ${layers} Ebenen` : n === 0 ? ": nichts Sichtbares." : `: zu viele. Bitte auf höchstens ${im.MAX_IMPORT_LAYERS} reduzieren.`);
  $<HTMLButtonElement>("imgGo").disabled = !ok;
}

async function importPending(): Promise<void> {
  if (!pending?.data) return;
  const p = pending;
  const colors = Math.max(0, Math.min(im.MAX_IMPORT_LAYERS, Math.floor(Number($<HTMLInputElement>("imgColors").value) || 0)));
  say("Importiere …");
  await new Promise((r) => setTimeout(r, 20));
  try {
    const r = im.importImage(p.data!, colors);
    pending = null;
    if (scriptImage) {
      const s = scriptImage;
      scriptImage = null;
      $("conWait").hidden = true;
      showPanel(null);
      s.target.history = new c.History(r.doc);
      s.target.selection = c.emptySelection();
      s.target.ox = s.target.oy = 0;
      s.target.dirty = true;
      refresh();
      s.resolve(`Bild ${r.width} × ${r.height} Punkte in ${r.layers} Ebenen geladen.`);
      return;
    }
    showPanel(null);
    openWindow(r.doc, p.name);
    say(`${r.width} × ${r.height} Punkte in ${r.layers} Ebenen importiert (Bild hatte ${r.colors} Farben).`);
  } catch (err) {
    say((err as Error).message);
  }
}

// ---------- MegaPixel und Analyse ----------

// Vorschau: Die MegaPixel-Ansicht des aktiven Fensters folgt dem Schieberegler.
let pix: { w: Win; show: boolean; size: number } | null = null;
let pixFrame = 0;

function openPixPanel(): void {
  if (!active) return;
  if (!c.activeLayer(active.history.present).pixels.size && !active.history.present.layers.some((l) => l.pixels.size || l.shapes.length)) { say("Das Grid ist leer."); return; }
  pix = { w: active, show: active.mega.show, size: active.mega.size };
  active.mega.show = true;
  $<HTMLInputElement>("pixSize").value = String(active.mega.size);
  $<HTMLInputElement>("pixGrid").checked = active.mega.grid;
  $<HTMLInputElement>("pixLabels").checked = active.mega.labels;
  showPanel("pixPanel");
  updatePixPanel();
}

function updatePixPanel(): void {
  if (!pix) return;
  const w = pix.w;
  w.mega.size = Math.max(2, Math.min(200, Number($<HTMLInputElement>("pixSize").value)));
  w.mega.grid = $<HTMLInputElement>("pixGrid").checked;
  w.mega.labels = $<HTMLInputElement>("pixLabels").checked;
  $("pixValue").textContent = `${w.mega.size} × ${w.mega.size}`;
  $<HTMLInputElement>("megaSize").value = String(w.mega.size);
  render(w);
  const blocks = w.megaCache?.blocks;
  if (!blocks) return;
  let bx = 0, by = 0;
  for (const k of blocks.keys()) { const [x, y] = im.blockOf(k); bx = Math.max(bx, x + 1); by = Math.max(by, y + 1); }
  $("pixInfo").textContent = $<HTMLInputElement>("pixSmall").checked
    ? `${blocks.size} Blöcke → neues Grid mit ${bx} × ${by} Punkten`
    : `${blocks.size} Blöcke → neues Grid in gleicher Größe`;
}

/** Beendet die Vorschau; keep = Blockgröße behalten, sonst auf die vorherigen Werte zurück. */
function endPixPreview(keepSize: boolean): void {
  if (!pix) return;
  pix.w.mega.show = pix.show;
  if (!keepSize) pix.w.mega.size = pix.size;
  const w = pix.w;
  pix = null;
  if (w === active) refresh(); else render(w);
}

function pixelate(): void {
  if (!pix) return;
  const w = pix.w, small = $<HTMLInputElement>("pixSmall").checked;
  try {
    const msg = pixelateWindow(w, small, () => { showPanel(null); endPixPreview(true); });
    say(msg);
  } catch (err) {
    say((err as Error).message);
  }
}

/** Verpixelt ein Grid in ein neues Fenster und meldet das Ergebnis; wirft bei leerem Grid oder zu großem Ergebnis. */
function pixelateWindow(w: Win, small: boolean, beforeOpen: () => void = () => {}): string {
  const n = w.mega.size, d = w.history.present;
  const blocks = im.megaBlocks(d, n);
  if (!blocks.size) throw new Error("Das Grid ist leer.");
  const doc = im.pixelate(d, n, small ? "point" : "fill", blocks);
  beforeOpen();
  openWindow(doc, `${w.title} verpixelt`);
  return small ? `Verpixelt: ein Punkt je ${n} × ${n}-Block, ${blocks.size} Blöcke.` : `Verpixelt in ${n} × ${n}-Blöcken, ${blocks.size} Blöcke gefüllt.`;
}

let lastAnalysis: { w: Win; doc: c.Doc; a: im.Analysis } | null = null;

function analyze(): void {
  if (!active) return;
  const w = active, doc = w.history.present;
  const a = im.analyze(doc, w.mega.size);
  if (!a.total) { say("Das Grid ist leer."); return; }
  lastAnalysis = { w, doc, a };
  $("anaTitle").textContent = `${w.title}: ${a.total} Blöcke à ${a.size} × ${a.size} (${a.blocksX} × ${a.blocksY})`;
  const list = $("anaList");
  list.textContent = "";
  for (const r of a.rows) {
    const row = document.createElement("div");
    row.className = "arow";
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = r.layer.color;
    const name = document.createElement("span");
    name.textContent = r.layer.name;
    const count = document.createElement("span");
    count.textContent = String(r.count);
    const share = document.createElement("span");
    share.textContent = `${Math.round((r.count / a.total) * 100)} %`;
    row.append(sw, name, count, share);
    list.append(row);
  }
  showPanel("anaPanel");
}

// ---------- Konsole ----------

let scriptImage: { target: Win; resolve: (m: string) => void; reject: (e: Error) => void } | null = null;
let conBusy = false;
let conTarget: Win | null = null;
const conVars = new Map<string, sc.Value>();
const conHistory: string[] = [];
let conPos = 0;

function abortScriptImage(): void {
  if (!scriptImage) return;
  const s = scriptImage;
  scriptImage = null;
  $("conWait").hidden = true;
  s.reject(new Error("Die Bildauswahl wurde abgebrochen."));
}

function conPrint(kind: "info" | "error" | "echo", msg: string): void {
  const log = $("conLog");
  const line = document.createElement("div");
  line.textContent = (kind === "error" ? "Fehler: " : "") + msg;
  if (kind !== "info") line.className = kind;
  log.append(line);
  log.scrollTop = log.scrollHeight;
}

function setConsole(open: boolean): void {
  $("console").hidden = !open;
  document.body.classList.toggle("conOpen", open);
  if (open) $<HTMLInputElement>("conIn").focus();
}

async function conRun(src: string, echo: boolean): Promise<void> {
  if (conBusy) return;
  const lines = src.split(/\r?\n/);
  if (echo) for (const l of lines) if (l.trim()) conPrint("echo", "> " + l.trim());
  const first = src.trim().toLowerCase();
  if (first === "help" || first === "hilfe" || first === "?") { conPrint("info", sc.helpText()); return; }
  if (first === "clear" || first === "cls") { $("conLog").textContent = ""; return; }
  if (!src.trim()) return;
  const grid = (): Win => {
    const w = conTarget && wins.includes(conTarget) ? conTarget : active;
    if (!w) throw new Error("Es ist kein Grid geöffnet.");
    return w;
  };
  const host: sc.Host = {
    showGrid: (on) => { const w = grid(); w.history.present = { ...w.history.present, showGrid: on }; refresh(); },
    setGridDistance: (n) => {
      if (n < 1 || n > c.MAX_DISTANCE) throw new Error(`Der Rasterabstand muss zwischen 1 und ${c.MAX_DISTANCE} liegen.`);
      zoomTo(grid(), n);
    },
    showMegaPixel: (on) => { grid().mega.show = on; refresh(); },
    setMegaPixelSize: (n) => {
      if (n < 2 || n > 200) throw new Error("Die Blockgröße muss zwischen 2 und 200 liegen.");
      grid().mega.size = n;
      refresh();
    },
    setCurrentGrid: (i) => {
      if (i < 0 || i >= wins.length) throw new Error(`Ungültiger Grid-Index ${i}. Es gibt ${wins.length} Grid(s), also 0 bis ${wins.length - 1}.`);
      conTarget = wins[i];
    },
    analyze: () => {
      const w = grid(), a = im.analyze(w.history.present, w.mega.size);
      if (!a.total) throw new Error("Das Grid ist leer.");
      return im.analysisText(w.history.present, a);
    },
    pixelate: (mode) => pixelateWindow(grid(), mode === "point"),
    loadImage: (colors) => new Promise<string>((resolve, reject) => {
      scriptImage = { target: grid(), resolve, reject };
      $<HTMLInputElement>("imgColors").value = String(Math.max(0, Math.min(im.MAX_IMPORT_LAYERS, colors)));
      $("conWait").hidden = false;
    }),
  };
  conBusy = true;
  $<HTMLInputElement>("conIn").disabled = true;
  try {
    await sc.runScript(src, host, (k, m) => conPrint(k, m), conVars);
  } finally {
    conBusy = false;
    $<HTMLInputElement>("conIn").disabled = false;
    $<HTMLInputElement>("conIn").focus();
    refresh();
  }
}

async function runScriptFile(file: File): Promise<void> {
  setConsole(true);
  conPrint("info", `Skript ${file.name}:`);
  await conRun(await file.text(), false);
}

// ---------- Bedienung ----------

function setTool(t: Tool): void {
  tool = t;
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === t)));
}

function undo(redo: boolean): void {
  if (!active) return;
  if (redo ? active.history.redo() : active.history.undo()) {
    active.selection = c.emptySelection();
    active.dirty = true;
    refresh();
  }
}

function deleteSelection(): void {
  if (!active) return;
  const sel = active.selection;
  if (!sel.pixels.size && !sel.shapes.size) return;
  active.selection = c.emptySelection();
  apply((d) => c.removeSelected(d, sel));
}

document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool as Tool)));
$("newWin").onclick = () => openWindow(c.newDoc());
$("open").onclick = () => $<HTMLInputElement>("file").click();
$<HTMLInputElement>("file").onchange = (e) => {
  const input = e.target as HTMLInputElement;
  Array.from(input.files ?? []).forEach(openFile);
  input.value = "";
};
$("save").onclick = () => void save();
$("png").onclick = () => showPanel($("pngPanel").hidden ? "pngPanel" : null);
$("imgOpen").onclick = () => $<HTMLInputElement>("imgFile").click();
$<HTMLInputElement>("imgFile").onchange = (e) => {
  const input = e.target as HTMLInputElement;
  Array.from(input.files ?? []).slice(0, 1).forEach(openImage);
  input.value = "";
};
$("imgSide").onchange = updateImgPanel;
$("imgColors").oninput = updateImgPanel;
$("imgGo").onclick = () => void importPending();
$("imgCancel").onclick = () => { pending = null; showPanel(null); };
$("mega").onchange = () => { if (active) { active.mega.show = $<HTMLInputElement>("mega").checked; render(active); } };
$("megaSize").onchange = () => {
  if (!active) return;
  active.mega.size = Math.max(2, Math.min(200, Math.floor(Number($<HTMLInputElement>("megaSize").value) || 20)));
  refresh();
};
$("script").onclick = () => setConsole(!!$("console").hidden);
$("conClose").onclick = () => setConsole(false);
$("conClear").onclick = () => { $("conLog").textContent = ""; };
$("conRunFile").onclick = () => $<HTMLInputElement>("conFile").click();
$<HTMLInputElement>("conFile").onchange = (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = "";
  if (f) void runScriptFile(f);
};
$<HTMLSelectElement>("conSample").onchange = (e) => {
  const sel = e.target as HTMLSelectElement;
  const src = sc.SAMPLES[sel.value];
  sel.value = "";
  if (src) { conPrint("info", "Beispielskript:"); void conRun(src, true); }
};
$("conPick").onclick = () => $<HTMLInputElement>("imgFile").click();
$("conAbort").onclick = abortScriptImage;
const conIn = $<HTMLInputElement>("conIn");
let sug: sc.Suggestions = { from: 0, items: [] };
let sugSel = -1;
function showSuggest(): void {
  sug = sc.suggest(conIn.value, ["help", "clear"], [...conVars.keys()].map((k) => k.toLowerCase()));
  sugSel = -1;
  const box = $("conSuggest");
  box.textContent = "";
  if (sug.hint) {
    const h = document.createElement("div");
    h.className = "hint";
    h.textContent = sug.hint;
    box.append(h);
  }
  sug.items.forEach((it, i) => {
    const row = document.createElement("div");
    row.className = "item";
    row.dataset.i = String(i);
    const a = document.createElement("span");
    a.textContent = it.label;
    const b = document.createElement("span");
    b.className = "det";
    b.textContent = it.detail;
    row.append(a, b);
    row.onmousedown = (ev) => { ev.preventDefault(); acceptSuggest(i); };
    box.append(row);
  });
  box.hidden = !box.childElementCount;
}
function markSuggest(): void {
  $("conSuggest").querySelectorAll(".item").forEach((el, i) => el.classList.toggle("sel", i === sugSel));
}
function acceptSuggest(i: number): void {
  const it = sug.items[i];
  if (!it) return;
  conIn.value = conIn.value.slice(0, sug.from) + it.insert;
  showSuggest();
  conIn.focus();
}
conIn.oninput = showSuggest;
conIn.onblur = () => { $("conSuggest").hidden = true; };
conIn.onkeydown = (e) => {
  const open = !$("conSuggest").hidden && sug.items.length > 0;
  if (open && e.key === "Tab") { e.preventDefault(); acceptSuggest(sugSel >= 0 ? sugSel : 0); return; }
  if (open && e.key === "Escape") { e.preventDefault(); $("conSuggest").hidden = true; return; }
  if (open && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    const n = sug.items.length;
    sugSel = e.key === "ArrowDown" ? (sugSel + 1) % n : (sugSel - 1 + n) % n;
    markSuggest();
    return;
  }
  if (open && e.key === "Enter" && sugSel >= 0) { e.preventDefault(); acceptSuggest(sugSel); return; }
  if (e.key === "Enter") {
    $("conSuggest").hidden = true;
    const v = conIn.value;
    conIn.value = "";
    if (v.trim()) { conHistory.push(v); conPos = conHistory.length; }
    void conRun(v, true);
  } else if (e.key === "ArrowUp" && conPos > 0) {
    conIn.value = conHistory[--conPos]; e.preventDefault();
  } else if (e.key === "ArrowDown") {
    conPos = Math.min(conPos + 1, conHistory.length);
    conIn.value = conHistory[conPos] ?? ""; e.preventDefault();
  }
};
conIn.onpaste = (e) => {
  const text = e.clipboardData?.getData("text") ?? "";
  if (/\r|\n/.test(text)) { e.preventDefault(); void conRun(text, true); }
};
$("pixelate").onclick = () => (pix ? showPanel(null) : openPixPanel());
$("pixGo").onclick = pixelate;
$("pixCancel").onclick = () => showPanel(null);
$("pixSize").oninput = () => { cancelAnimationFrame(pixFrame); pixFrame = requestAnimationFrame(updatePixPanel); };
$("pixSmall").onchange = updatePixPanel;
$("pixGrid").onchange = updatePixPanel;
$("pixLabels").onchange = updatePixPanel;
$("analyze").onclick = analyze;
$("anaClose").onclick = () => showPanel(null);
$("anaSave").onclick = () => {
  if (lastAnalysis) void offer(`${baseName(lastAnalysis.w)}.analyse.txt`, new Blob([im.analysisText(lastAnalysis.doc, lastAnalysis.a)], { type: "text/plain" }));
};
$("pngScale").onchange = updatePngPanel;
$("pngSave").onclick = () => void exportPng();
$("pngCancel").onclick = () => showPanel(null);
$("undo").onclick = () => undo(false);
$("redo").onclick = () => undo(true);
$("addLayer").onclick = () => apply(c.addLayer);
$("removeLayer").onclick = () => { if (active) active.selection = c.emptySelection(); apply((d) => c.removeLayer(d, d.activeId)); };
$("clearLayer").onclick = () => { if (active) active.selection = c.emptySelection(); apply((d) => c.clearLayer(d, d.activeId)); };
$("up").onclick = () => apply((d) => c.raiseLayer(d, d.activeId, 1));
$("down").onclick = () => apply((d) => c.raiseLayer(d, d.activeId, -1));
$<HTMLInputElement>("zoom").oninput = (e) => active && zoomTo(active, Number((e.target as HTMLInputElement).value));
$("home").onclick = resetView;
$<HTMLInputElement>("showGrid").onchange = (e) => view({ showGrid: (e.target as HTMLInputElement).checked });

desk.addEventListener("dragover", (e) => e.preventDefault());
desk.addEventListener("drop", (e) => { e.preventDefault(); Array.from(e.dataTransfer?.files ?? []).forEach(openFile); });

window.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const el = e.target as HTMLElement;
  if (k !== "escape" && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && ["text", "number"].includes((el as HTMLInputElement).type)))) return;
  if (mod && k === "z") { e.preventDefault(); undo(e.shiftKey); }
  else if (mod && k === "s") { e.preventDefault(); void save(); }
  else if (mod && k === "o") { e.preventDefault(); $<HTMLInputElement>("file").click(); }
  else if (mod && k === "0") { e.preventDefault(); resetView(); }
  else if (mod && k === "a" && active) {
    e.preventDefault();
    active.selection = c.selectAll(c.activeLayer(active.history.present));
    setTool("select");
    refresh();
  } else if (k === "backspace" || k === "delete") { e.preventDefault(); deleteSelection(); }
  else if (k === "escape" && PANELS.some((p) => !$(p).hidden)) showPanel(null);
  else if (k === "escape" && active) { active.selection = c.emptySelection(); refresh(); }
});

function icon(): string {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#23262d";
  g.beginPath();
  g.roundRect(8, 8, 240, 240, 52);
  g.fill();
  const colors = ["#ff00d2", "#740018", "#619df1", "#cccc33", "#cc3333"];
  [[0, 0, 0], [1, 0, 1], [2, 0, 0], [0, 1, 1], [1, 1, 2], [2, 1, 3], [0, 2, 4], [2, 2, 4]].forEach(([x, y, i]) => {
    g.fillStyle = colors[i];
    g.fillRect(52 + x * 54, 52 + y * 54, 46, 46);
  });
  return cv.toDataURL("image/png");
}

setTool("point");
openWindow(c.newDoc());
say("Neu: mit dem Punktwerkzeug zeichnen, oder eine GDF-Datei öffnen.");

(async () => {
  if (!(window as any).claude?.use) return;
  downloads = await claude.use("downloads");
  const desktop = await claude.use("desktop");
  desktop?.app?.dock.setIcon(icon()).catch(() => {});
  desktop?.Menu?.setApplicationMenu([
    { label: "Datei", submenu: [
      { label: "Neues Grid", accelerator: "CmdOrCtrl+N", click: () => openWindow(c.newDoc()) },
      { label: "Öffnen … (⌘O)", click: () => $<HTMLInputElement>("file").click() },
      { label: "Bild … (Umschalt+⌘O)", accelerator: "CmdOrCtrl+Shift+O", click: () => $<HTMLInputElement>("imgFile").click() },
      { type: "separator" },
      { label: "Speichern (⌘S)", click: () => void save() },
      { label: "Als PNG exportieren …", accelerator: "CmdOrCtrl+E", click: () => showPanel("pngPanel") },
    ] },
    { role: "editMenu" },
    { label: "Grid", submenu: [
      { label: "Rückgängig (⌘Z)", click: () => undo(false) },
      { label: "Wiederholen (Umschalt+⌘Z)", click: () => undo(true) },
      { type: "separator" },
      { label: "Zu 0,0 (⌘0)", click: resetView },
      { label: "MegaPixel ein/aus", click: () => { if (active) { active.mega.show = !active.mega.show; refresh(); } } },
      { label: "Verpixeln …", click: () => (pix ? showPanel(null) : openPixPanel()) },
      { label: "Analyse", click: analyze },
    ] },
    { label: "Konsole", submenu: [
      { label: "Konsole ein/aus", accelerator: "CmdOrCtrl+Shift+R", click: () => setConsole(!!$("console").hidden) },
      { label: "Skript-Datei ausführen …", click: () => $<HTMLInputElement>("conFile").click() },
    ] },
  ]).catch(() => {});
})();
