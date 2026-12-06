import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import * as c from "../build/core.mjs";
import * as f from "../build/files.mjs";
import * as im from "../build/image.mjs";
import * as sc from "../build/script.mjs";

const cells = (d) => c.activeLayer(d).pixels.size;

test("Pixel malen und radieren", () => {
  let d = c.paintCells(c.newDoc(), [[1, 1], [2, 1], [1, 1], [-1, 0]]);
  assert.equal(cells(d), 2);
  d = c.paintCells(d, [[1, 1]], true);
  assert.equal(cells(d), 1);
});

test("Quadrat nimmt den größeren Mausabstand (Fehler der Java-Version)", () => {
  const s = c.shapeFromDrag("square", 1, 10, 10, 15, 11);
  assert.deepEqual([s.a, s.b], [10, 10]);
});

test("Rechteck wird als Umriss gerastert", () => {
  const set = new Set(c.shapeCells(c.shapeFromDrag("rect", 1, 5, 5, 7, 6)).map(String));
  assert.ok(set.has("3,4") && set.has("7,6"));
  assert.ok(!set.has("5,5"));
});

test("Die letzte Ebene bleibt erhalten, IDs werden nicht neu vergeben", () => {
  let d = c.newDoc();
  assert.equal(c.removeLayer(d, 1), d);
  d = c.removeLayer(c.addLayer(c.addLayer(d)), 2);
  assert.deepEqual(d.layers.map((l) => l.id), [1, 3]);
});

test("Auswahl verschieben, auch überlappend", () => {
  const d = c.paintCells(c.newDoc(), [[1, 1], [2, 1]]);
  const r = c.moveSelected(d, c.selectAll(c.activeLayer(d)), 1, 0);
  assert.deepEqual([...c.activeLayer(r.doc).pixels].map(c.unkey), [[2, 1], [3, 1]]);
});

test("Rückgängig und Wiederholen", () => {
  const h = new c.History(c.newDoc());
  h.commit(c.paintCells(h.present, [[1, 1]]));
  assert.ok(h.undo());
  assert.equal(cells(h.present), 0);
  assert.ok(h.redo());
  assert.equal(cells(h.present), 1);
});

test("GDF: weggelassene Koordinate ist 0, fremde Formen werden gemeldet", () => {
  const xml = `<java><object class="Grids.XMLGrid"><void property="layers"><object class="java.util.ArrayList">
    <void method="add"><object class="Grids.XMLLayer"><void property="geometryObjects"><object class="java.util.ArrayList">
      <void method="add"><object class="Uniwork.Graphics.NGPoint2D"><void property="y"><double>3.0</double></void></object></void>
      <void method="add"><object class="Uniwork.Graphics.NGSpline2D"/></void>
    </object></void></object></void></object></void></object></java>`;
  const r = f.readGdf(new DOMParser().parseFromString(xml, "text/xml").documentElement);
  assert.deepEqual([...r.doc.layers[0].pixels].map(c.unkey), [[0, 3]]);
  assert.deepEqual(r.skipped, { NGSpline2D: 1 });
});

const sample = process.env.GDF_SAMPLE;
test("GDF: echte Datei, danach verlustfrei über JSON", { skip: !(sample && existsSync(sample)) }, () => {
  const r = f.readGdf(new DOMParser().parseFromString(readFileSync(sample, "utf8"), "text/xml").documentElement);
  assert.equal(r.doc.layers.length, 10);
  assert.equal(r.points, 1875);
  assert.deepEqual(r.skipped, {});
  assert.deepEqual(f.fromJson(f.toJson(r.doc)), r.doc);
});

test("GDF: alle Formen aus einer mit Java erzeugten Datei", () => {
  const xml = readFileSync(new URL("./formen.gdf", import.meta.url), "utf8");
  const r = f.readGdf(new DOMParser().parseFromString(xml, "text/xml").documentElement);
  assert.deepEqual([r.points, r.shapes, r.skipped], [1, 7, {}]);
  assert.deepEqual(r.doc.layers[0].shapes.map(({ id, ...s }) => s), [
    { kind: "line", x1: 3, y1: 4, x2: 20, y2: 9 },
    { kind: "rect", x: 30, y: 31, a: 8, b: 6 },
    { kind: "square", x: 50, y: 51, a: 10, b: 10 },
    { kind: "circle", x: 60, y: 61, rx: 7, ry: 7 },
    { kind: "ellipse", x: 80, y: 81, rx: 9, ry: 4 },
    { kind: "line", x1: 0, y1: 0, x2: 0, y2: 5 },
    { kind: "circle", x: 0, y: 40, rx: 3, ry: 3 },
  ]);
  assert.equal(new Set(r.doc.layers[0].shapes.map((s) => s.id)).size, 7);
  assert.deepEqual(f.fromJson(f.toJson(r.doc)), r.doc);
});

test("Bildausschnitt umfasst nur das Gezeichnete", () => {
  assert.equal(c.picture(c.newDoc()), null);
  const p = c.picture(c.paintCells(c.newDoc(), [[5, 7], [9, 8]]));
  assert.deepEqual([p.x, p.y, p.width, p.height, p.cells.length], [5, 7, 5, 2, 2]);
});

const rgba = (w, h, px) => ({ width: w, height: h, data: Uint8ClampedArray.from(px.flatMap(([r, g, b, a = 255]) => [r, g, b, a])) });

test("Octree: reduziert auf die gewünschte Zahl, nahe Farben werden gewichtet gemittelt", () => {
  const t = new im.ColorOctree();
  t.add(200, 0, 0, 90); t.add(202, 0, 0, 10); t.add(0, 0, 255, 50); t.add(0, 255, 0, 50);
  assert.equal(t.leaves, 4);
  t.quantize(3);
  assert.equal(t.leaves, 3);
  assert.equal(t.colorOf(200, 0, 0), t.colorOf(202, 0, 0));
  assert.equal(t.colorOf(200, 0, 0) >> 16, 200); // (200*90+202*10)/100 = 200,2 -> 200
  assert.equal(t.colorOf(0, 0, 255), 255);
  t.quantize(1);
  assert.equal(t.leaves, 1);
});

test("Octree: viele zufällige Farben ergeben höchstens die Zielzahl", () => {
  let s = 12345;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) % 256;
  const px = Array.from({ length: 4000 }, () => [rnd(), rnd(), rnd()]);
  const r = im.importImage(rgba(100, 40, px), 42);
  assert.ok(r.layers <= 42 && r.layers > 10, String(r.layers));
  assert.equal(r.doc.layers.reduce((n, l) => n + l.pixels.size, 0), 4000);
});

test("Bildimport: eine Ebene je Farbe, Transparenz wird übersprungen", () => {
  const r = im.importImage(rgba(3, 2, [[255, 0, 0], [0, 0, 255], [255, 0, 0], [9, 9, 9, 0], [0, 0, 255], [255, 0, 0]]), 0);
  assert.equal(r.layers, 2);
  assert.deepEqual(r.doc.layers.map((l) => [l.color, l.pixels.size]), [["#ff0000", 3], ["#0000ff", 2]]);
  assert.throws(() => im.importImage(rgba(1, 1, [[1, 1, 1, 0]]), 0));
});

test("Bildimport ohne Reduktion lehnt zu viele Farben ab", () => {
  const px = Array.from({ length: 300 }, (_, i) => [i % 256, Math.floor(i / 256), 0]);
  assert.throws(() => im.importImage(rgba(300, 1, px), 0), /reduzieren/);
  assert.ok(im.importImage(rgba(300, 1, px), 20).layers <= 20);
});

test("MegaPixel: dominante Ebene je Block, Gleichstand zugunsten der früheren Ebene", () => {
  let d = c.addLayer(c.newDoc()); // Ebenen 1 und 2, aktiv 2
  d = c.paintCells(d, [[0, 0], [1, 0], [2, 0]]);                           // Ebene 2: 3 im Block 0/0
  d = { ...d, activeId: 1 };
  d = c.paintCells(d, [[0, 1], [1, 1], [4, 0], [5, 0], [6, 0], [7, 0]]);   // Ebene 1: 2 im Block 0/0, 2 in Block 1/0 bei n=4 (4..7)
  const b = im.megaBlocks(d, 4);
  assert.deepEqual(b.get(im.blockKey(0, 0)), { layerId: 2, count: 3 });
  assert.deepEqual(b.get(im.blockKey(1, 0)), { layerId: 1, count: 4 });
  d = c.paintCells({ ...d, activeId: 2 }, [[4, 5], [5, 5]]);
  d = c.paintCells({ ...d, activeId: 1 }, [[6, 5], [7, 5]]);
  assert.equal(im.megaBlocks(d, 4).get(im.blockKey(1, 1)).layerId, 1);
});

test("Verpixeln: Blöcke füllen oder ein Punkt je Block", () => {
  const d = c.paintCells(c.newDoc(), [[0, 0], [1, 0], [5, 5]]);
  const fill = im.pixelate(d, 4, "fill");
  assert.equal(c.activeLayer(fill).pixels.size, 32);
  const small = im.pixelate(d, 4, "point");
  assert.deepEqual([...c.activeLayer(small).pixels].map(c.unkey).sort(), [[0, 0], [1, 1]]);
  assert.equal(small.gridDistance, d.gridDistance * 4);
});

test("Analyse: Anzahl und Lage ab 1, hellste Ebene zuerst", () => {
  let d = c.setLayerColor(c.addLayer(c.newDoc()), 1, "#202020");
  d = c.setLayerColor(d, 2, "#f0f0f0");
  d = c.paintCells(d, [[0, 0], [9, 0]]);
  d = c.paintCells({ ...d, activeId: 1 }, [[4, 4]]);
  const a = im.analyze(d, 4);
  assert.deepEqual(a.rows.map((r) => [r.layer.id, r.count]), [[2, 2], [1, 1]]);
  assert.deepEqual(a.rows[0].coords, [[1, 1], [3, 1]]);
  assert.deepEqual([a.total, a.blocksX, a.blocksY], [3, 3, 2]);
  assert.match(im.analysisText(d, a), /Koordinaten=1\/1;3\/1/);
});

function mockHost(calls) {
  return new Proxy({}, { get: (_, name) => (...a) => { calls.push([name, ...a]); return name === "analyze" ? "A" : name === "loadImage" ? Promise.resolve("geladen") : name === "pixelate" ? "P" : undefined; } });
}
const run = async (src) => { const calls = [], log = []; const r = await sc.runScript(src, mockHost(calls), (k, m) => log.push([k, m])); return { r, calls, log }; };

test("Skript: die mitgelieferten Java-Skripte laufen", async () => {
  let x = await run(sc.SAMPLES["ImageImportWithCQ.asf"]);
  assert.ok(x.r.ok);
  assert.deepEqual(x.calls.map((c) => c.join(" ")), ["loadImage 42", "setGridDistance 2", "showGrid false", "showMegaPixel true"]);
  x = await run(sc.SAMPLES["AnalyzeGrid.asf"]);
  assert.deepEqual(x.calls.map((c) => c[0]), ["showMegaPixel", "analyze"]);
  assert.deepEqual(x.log, [["info", "A"]]);
});

test("Skript: Kommentare, Groß-/Kleinschreibung, Variablen und Rechnen", async () => {
  const x = await run("// nur Kommentar\ngrid.setgriddistance 5 // am Zeilenende\nAdd 2 3 => sum\nMult :sum 4 => p\nAddString \"ab c\" :p\nGrid.SetCurrentGrid :sum");
  assert.ok(x.r.ok, JSON.stringify(x.log));
  assert.deepEqual(x.log.map((l) => l[1]), ["5", "20", "ab c20"]);
  assert.deepEqual(x.calls.map((c) => c.join(" ")), ["setGridDistance 5", "setCurrentGrid 5"]);
});

test("Skript: Fehler nennen die Zeile und stoppen vor der Ausführung", async () => {
  let x = await run("Grid.ShowGrid\nGrid.Gibtsnicht");
  assert.equal(x.calls.length, 0);
  assert.match(x.log[0][1], /^Zeile 2: Unbekannter Befehl/);
  x = await run("Grid.SetGridDistance");
  assert.match(x.log[0][1], /Zeile 1: SetGridDistance erwartet 1 Parameter/);
  x = await run("Grid.ShowGrid\nGrid.SetGridDistance abc");
  assert.equal(x.calls.length, 1);
  assert.match(x.log[0][1], /Zeile 2: Value muss eine ganze Zahl/);
  x = await run("Add 1 :leer");
  assert.match(x.log[0][1], /Variable :leer hat keinen Wert/);
});

test("Skript: Host-Fehler werden mit Zeile gemeldet, Bild laden wartet", async () => {
  const base = mockHost([]);
  const host = new Proxy(base, { get: (t, n) => (n === "setCurrentGrid" ? () => { throw new Error("Ungültiger Index."); } : t[n]) });
  const log = [];
  const r = await sc.runScript("Grid.ShowGrid\nGrid.SetCurrentGrid 9", host, (k, m) => log.push(m));
  assert.equal(r.ok, false);
  assert.deepEqual(log, ["Zeile 2: Ungültiger Index."]);
  assert.match(sc.helpText(), /Grid\.SetCurrentGrid <Index>/);
});

test("suggest: Befehlsnamen, Parameter und Variablen", () => {
  let r = sc.suggest("grid.setg");
  assert.equal(r.items[0].insert, "Grid.SetGridDistance ");
  r = sc.suggest("setmega");
  assert.equal(r.items[0].insert, "Grid.SetMegaPixelSize ");
  r = sc.suggest("he", ["help", "clear"]);
  assert.ok(r.items.some((i) => i.insert === "Application.Help") && r.items.some((i) => i.insert === "help"));
  r = sc.suggest("Grid.Pixelate p");
  assert.deepEqual(r.items.map((i) => i.insert), ["point"]);
  assert.equal(r.from, "Grid.Pixelate ".length);
  assert.ok(r.hint.includes("Pixelate [Mode]"));
  r = sc.suggest("Base.Add :a", [], ["alpha", "beta"]);
  assert.deepEqual(r.items.map((i) => i.insert), [":alpha"]);
  assert.equal(sc.suggest("").items.length, 0);
  assert.equal(sc.suggest("Grid.Nope x").items.length, 0);
});
