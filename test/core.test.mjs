import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import * as c from "../build/core.mjs";
import * as f from "../build/files.mjs";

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
