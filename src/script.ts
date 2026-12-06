// Skriptsprache der Java-Version (.asf): eine Zeile ein Befehl, "Objekt.Methode Parameter ...",
// "//" beginnt einen Kommentar, ":name" liest eine Variable, "=> name" speichert das Ergebnis.
// Reine Logik ohne DOM; die Grid-Fenster hängen über das Host-Objekt dran.

export interface Host {
  showGrid(on: boolean): void;
  setGridDistance(n: number): void;
  showMegaPixel(on: boolean): void;
  setMegaPixelSize(n: number): void;
  /** Index wie in der Java-Version: 0 = erstes Grid. Wirft bei ungültigem Index. */
  setCurrentGrid(index: number): void;
  analyze(): string;
  pixelate(mode: "fill" | "point"): string;
  /** Lässt die Person ein Bild wählen und lädt es mit Farbreduktion in das aktuelle Grid. */
  loadImage(colors: number): Promise<string>;
}

export type Log = (kind: "info" | "error", message: string) => void;
type Kind = "int" | "double" | "string" | "any";
export type Value = string | number | undefined;

interface Param { name: string; kind: Kind; optional?: boolean }
interface Command {
  name: string;
  description: string;
  params: Param[];
  run(args: Value[], host: Host, log: Log): Value | void | Promise<Value | void>;
}

export interface Statement { line: number; object: string; method: string; params: string[]; target?: string }

const num = (v: Value): number => v as number;

const COMMANDS: Record<string, Command[]> = {
  grid: [
    { name: "ShowGrid", description: "Zeigt das Raster.", params: [], run: (_, h) => h.showGrid(true) },
    { name: "HideGrid", description: "Blendet das Raster aus.", params: [], run: (_, h) => h.showGrid(false) },
    { name: "SetGridDistance", description: "Setzt den Rasterabstand (1 bis 64).", params: [{ name: "Value", kind: "int" }], run: ([n], h) => h.setGridDistance(num(n)) },
    { name: "ShowMegaPixel", description: "Zeigt die MegaPixel-Ansicht.", params: [], run: (_, h) => h.showMegaPixel(true) },
    { name: "HideMegaPixel", description: "Blendet die MegaPixel-Ansicht aus.", params: [], run: (_, h) => h.showMegaPixel(false) },
    { name: "SetMegaPixelSize", description: "Setzt die Blockgröße (2 bis 200). Neu in dieser Version.", params: [{ name: "Value", kind: "int" }], run: ([n], h) => h.setMegaPixelSize(num(n)) },
    { name: "SetCurrentGrid", description: "Wählt das Grid für die folgenden Befehle (0 = erstes).", params: [{ name: "Index", kind: "int" }], run: ([n], h) => h.setCurrentGrid(num(n)) },
    { name: "AnalyzeGrid", description: "Analysiert das aktuelle Grid und schreibt das Ergebnis ins Protokoll.", params: [], run: (_, h, log) => { log("info", h.analyze()); } },
    { name: "Pixelate", description: "Verpixelt das aktuelle Grid in ein neues (fill oder point). Neu in dieser Version.", params: [{ name: "Mode", kind: "string", optional: true }], run: ([m], h, log) => {
      if (m !== undefined && m !== "fill" && m !== "point") throw new Error("Pixelate erwartet fill oder point.");
      log("info", h.pixelate((m as "fill" | "point") ?? "fill"));
    } },
    { name: "LoadImageWithCQ", description: "Lädt ein Bild mit Farbreduktion in das aktuelle Grid. Die Farbzahl ist optional (Vorgabe 42).", params: [{ name: "Colors", kind: "int", optional: true }], run: async ([n], h, log) => { log("info", await h.loadImage(n === undefined ? 42 : num(n))); } },
  ],
  base: [
    { name: "Let", description: "Definiert eine Variable.", params: [{ name: "Variable", kind: "any" }], run: ([v]) => v },
    { name: "Add", description: "Addiert zwei Zahlen.", params: [{ name: "Operand1", kind: "double" }, { name: "Operand2", kind: "double" }], run: ([a, b], _, log) => out(log, num(a) + num(b)) },
    { name: "Sub", description: "Subtrahiert zwei Zahlen.", params: [{ name: "Operand1", kind: "double" }, { name: "Operand2", kind: "double" }], run: ([a, b], _, log) => out(log, num(a) - num(b)) },
    { name: "Neg", description: "Kehrt das Vorzeichen um.", params: [{ name: "Operand", kind: "double" }], run: ([a], _, log) => out(log, -num(a)) },
    { name: "Mult", description: "Multipliziert zwei Zahlen.", params: [{ name: "Operand1", kind: "double" }, { name: "Operand2", kind: "double" }], run: ([a, b], _, log) => out(log, num(a) * num(b)) },
    { name: "Div", description: "Dividiert zwei Zahlen.", params: [{ name: "Operand1", kind: "double" }, { name: "Operand2", kind: "double" }], run: ([a, b], _, log) => out(log, num(a) / num(b)) },
    { name: "AddString", description: "Hängt zwei Texte aneinander.", params: [{ name: "String1", kind: "string" }, { name: "String2", kind: "string" }], run: ([a, b], _, log) => out(log, String(a) + String(b)) },
  ],
  application: [
    { name: "Help", description: "Listet alle Befehle auf.", params: [], run: (_, __, log) => { log("info", helpText()); } },
    { name: "Quit", description: "Gibt es in dieser Version nicht: Die App wird über das Fenster beendet.", params: [], run: (_, __, log) => { log("info", "Quit ist hier ohne Wirkung. Beende die App über Cmd+Q."); } },
    { name: "ShowStage", description: "Gibt es in dieser Version nicht (die Konsole der Java-Version entfällt).", params: [{ name: "Stage", kind: "string", optional: true }], run: (_, __, log) => { log("info", "ShowStage ist hier ohne Wirkung: Das Protokoll steht in der Konsole."); } },
  ],
};

function out(log: Log, v: Value): Value {
  log("info", String(v));
  return v;
}

export function helpText(): string {
  const lines: string[] = [];
  for (const [obj, cmds] of Object.entries(COMMANDS)) {
    for (const c of cmds) {
      const sig = c.params.map((p) => (p.optional ? `[${p.name}]` : `<${p.name}>`)).join(" ");
      lines.push(`${obj[0].toUpperCase()}${obj.slice(1)}.${c.name}${sig ? " " + sig : ""}  ${c.description}`);
    }
  }
  return lines.join("\n");
}

export interface Suggestion { insert: string; label: string; detail: string }
export interface Suggestions { from: number; items: Suggestion[]; hint?: string }

const sigOf = (c: Command): string => c.params.map((p) => (p.optional ? `[${p.name}]` : `<${p.name}>`)).join(" ");

/** Vorschläge für den Zeilenanfang (Befehlsname) oder den aktuellen Parameter; die Eingabe endet am Cursor. */
export function suggest(line: string, extra: string[] = [], vars: string[] = []): Suggestions {
  const first = /^(\s*)(\S*)$/.exec(line);
  if (first) {
    const from = first[1].length, p = first[2].toLowerCase();
    if (!p) return { from, items: [] };
    const items: Suggestion[] = [];
    for (const [obj, cmds] of Object.entries(COMMANDS)) {
      for (const c of cmds) {
        const q = `${obj[0].toUpperCase()}${obj.slice(1)}.${c.name}`;
        if (q.toLowerCase().startsWith(p) || c.name.toLowerCase().startsWith(p)) {
          items.push({ insert: q + (c.params.length ? " " : ""), label: `${q}${sigOf(c) ? " " + sigOf(c) : ""}`, detail: c.description });
        }
      }
    }
    for (const w of extra) if (w.startsWith(p)) items.push({ insert: w, label: w, detail: "Konsole" });
    return { from, items: items.slice(0, 8) };
  }
  const m = /^\s*(\S+)((?:\s+\S+)*?)(\s+)(\S*)$/.exec(line);
  if (!m) return { from: line.length, items: [] };
  const [obj, method] = m[1].includes(".") ? m[1].split(".") : ["application", m[1]];
  const cmd = find(obj.toLowerCase(), method ?? "");
  if (!cmd) return { from: line.length, items: [] };
  const partial = m[4], from = line.length - partial.length;
  const index = m[2].trim() ? m[2].trim().split(/\s+/).length : 0;
  const hint = `${m[1]} ${sigOf(cmd)}  ${cmd.description}`;
  const param = cmd.params[index];
  let items: Suggestion[] = [];
  if (partial.startsWith(":")) {
    items = vars.filter((v) => (":" + v).toLowerCase().startsWith(partial.toLowerCase())).map((v) => ({ insert: ":" + v, label: ":" + v, detail: "Variable" }));
  } else if (param?.name === "Mode") {
    items = ["fill", "point"].filter((v) => v.startsWith(partial.toLowerCase())).map((v) => ({ insert: v, label: v, detail: v === "fill" ? "Blöcke füllen" : "ein Punkt je Block" }));
  }
  return { from, items, hint };
}

function find(object: string, method: string): Command | undefined {
  const m = method.toLowerCase();
  const pools = object === "base" || object === "application" ? [COMMANDS.base, COMMANDS.application] : [COMMANDS[object] ?? []];
  for (const pool of pools) for (const c of pool) if (c.name.toLowerCase() === m) return c;
  return undefined;
}

// ---------- Parser ----------

function tokens(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (let m: RegExpExecArray | null; (m = re.exec(line)); ) {
    if (m[2] !== undefined && m[2].startsWith("//")) break;
    out.push(m[1] ?? m[2]);
  }
  return out;
}

export class ScriptError extends Error {
  constructor(public line: number, message: string) { super(`Zeile ${line}: ${message}`); }
}

/** Zerlegt das Skript und prüft Befehle und Parameterzahl, bevor etwas ausgeführt wird. */
export function parseScript(src: string): Statement[] {
  const out: Statement[] = [];
  src.split(/\r?\n/).forEach((text, i) => {
    const line = i + 1;
    const t = tokens(text);
    if (!t.length) return;
    const dot = t[0].split(".");
    if (dot.length > 2 || !dot[dot.length - 1]) throw new ScriptError(line, `Ungültiger Befehl "${t[0]}".`);
    const object = (dot.length === 2 ? dot[0] : "application").toLowerCase();
    const method = dot[dot.length - 1];
    const cmd = find(object, method);
    if (!cmd) throw new ScriptError(line, `Unbekannter Befehl "${t[0]}". Application.Help listet alle Befehle.`);
    const rest = t.slice(1);
    const arrow = rest.indexOf("=>");
    let target: string | undefined;
    let params = rest;
    if (arrow >= 0) {
      params = rest.slice(0, arrow);
      if (rest.length !== arrow + 2) throw new ScriptError(line, "Nach => muss genau ein Variablenname stehen.");
      target = rest[arrow + 1];
    }
    const min = cmd.params.filter((p) => !p.optional).length;
    if (params.length < min || params.length > cmd.params.length)
      throw new ScriptError(line, `${cmd.name} erwartet ${min === cmd.params.length ? min : `${min} bis ${cmd.params.length}`} Parameter, angegeben sind ${params.length}.`);
    out.push({ line, object, method, params, target });
  });
  return out;
}

// ---------- Ausführung ----------

function convert(raw: string, kind: Kind, p: Param, vars: Map<string, Value>, line: number): Value {
  let v: Value = raw;
  if (raw.startsWith(":")) {
    const name = raw.slice(1).toUpperCase();
    if (!vars.has(name) || vars.get(name) === undefined) throw new ScriptError(line, `Die Variable ${raw} hat keinen Wert.`);
    v = vars.get(name);
  }
  if (kind === "int") {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isInteger(n)) throw new ScriptError(line, `${p.name} muss eine ganze Zahl sein.`);
    return n;
  }
  if (kind === "double") {
    const n = typeof v === "number" ? v : Number(v);
    if (v === "" || Number.isNaN(n)) throw new ScriptError(line, `${p.name} muss eine Zahl sein.`);
    return n;
  }
  return v;
}

export interface RunResult { commands: number; ok: boolean }

/** Führt das Skript aus. Beim ersten Fehler wird abgebrochen, vorher Ausgeführtes bleibt bestehen. */
export async function runScript(src: string, host: Host, log: Log, vars: Map<string, Value> = new Map()): Promise<RunResult> {
  let statements: Statement[];
  try { statements = parseScript(src); } catch (e) { log("error", (e as Error).message); return { commands: 0, ok: false }; }
  let commands = 0;
  for (const s of statements) {
    const cmd = find(s.object, s.method)!;
    try {
      const args = s.params.map((raw, i) => convert(raw, cmd.params[i].kind, cmd.params[i], vars, s.line));
      commands++;
      const result = await cmd.run(args, host, log);
      if (s.target) vars.set(s.target.toUpperCase(), result ?? undefined);
    } catch (e) {
      const msg = (e as Error).message;
      log("error", e instanceof ScriptError ? msg : `Zeile ${s.line}: ${msg}`);
      return { commands, ok: false };
    }
  }
  return { commands, ok: true };
}

/** Die beiden mitgelieferten Skripte der Java-Version. */
export const SAMPLES: Record<string, string> = {
  "AnalyzeGrid.asf": "Grid.ShowMegaPixel\nGrid.AnalyzeGrid",
  "ImageImportWithCQ.asf": "// Load grid with CQ\nGrid.LoadImageWithCQ\n// Set the Grid Distance\nGrid.SetGridDistance 2\n// Hide the Grid\nGrid.HideGrid\n// Show mega pixels\nGrid.ShowMegaPixel",
};
