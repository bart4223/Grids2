import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
mkdirSync("build", { recursive: true });
mkdirSync("dist", { recursive: true });
for (const m of ["core", "files", "image", "script"])
  await build({ entryPoints: [`src/${m}.ts`], bundle: true, format: "esm", outfile: `build/${m}.mjs` });
const js = (await build({ entryPoints: ["src/ui.ts"], bundle: true, format: "iife", write: false, target: "es2022", charset: "utf8" })).outputFiles[0].text;
writeFileSync("dist/Grids.html", readFileSync("src/page.html", "utf8").replace("/*APP*/", () => js.replaceAll("</script", "<\\/script")));
