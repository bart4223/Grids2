import * as c from "./core";
import { fromJson, readGdf, toJson, XNode } from "./files";

declare const claude: any;

type Tool = "select" | "point" | c.ShapeKind;

interface Win {
  title: string;
  history: c.History;
  selection: c.Selection;
  ox: number; // Bildschirmversatz in px
  oy: number;
  dirty: boolean;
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

function render(w: Win): void {
  const d = w.history.present, p = d.gridDistance, cv = w.canvas;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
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
  if (d.showGrid && p >= 4) {
    g.strokeStyle = d.gridColor;
    g.lineWidth = 1;
    g.beginPath();
    for (let x = -(w.ox % p); x <= W; x += p) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, H); }
    for (let y = -(w.oy % p); y <= H; y += p) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(W, Math.round(y) + 0.5); }
    g.stroke();
  }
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
  const w: Win = { title: title ?? `Grid ${counter}`, history: new c.History(doc), selection: c.emptySelection(), ox: 0, oy: 0, dirty: false, el, canvas: el.querySelector("canvas")! };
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
$("png").onclick = () => { $("pngPanel").hidden = !$("pngPanel").hidden; updatePngPanel(); };
$("pngScale").onchange = updatePngPanel;
$("pngSave").onclick = () => void exportPng();
$("pngCancel").onclick = () => { $("pngPanel").hidden = true; };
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
  else if (k === "escape" && !$("pngPanel").hidden) { $("pngPanel").hidden = true; }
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
})();
