# Grids

Grids is a simple graphic tool to draw pixel graphics. This is a rebuild in TypeScript of the original Java/JavaFX application.

## Features

- Several grid windows, each with its own document and undo history
- Layers with individual colors and drawing order
- Tools: selection, point, line, square, rectangle, circle, ellipse
- Zoom, optional grid lines, undo/redo
- Opens legacy `.gdf` files (points, lines, rectangles, squares, ellipses, circles)
- Saves and opens `.grids.json`
- PNG export, cropped to the drawing, 1 to 32 pixels per grid cell, with or without grid
- Image import (png, jpg, gif, bmp, webp): one point per pixel, one layer per color, optional color reduction with an octree (default 42 colors) and optional downscaling
- Console (button "Konsole", docked at the bottom): type commands line by line (autocomplete with suggestions and parameter hints, Tab accepts; history with up/down, `help`, `clear`), paste several lines, or run a script file; old command format with `//` comments, `=>`/`:name` variables; `Grid.ShowGrid`, `HideGrid`, `SetGridDistance`, `SetCurrentGrid`, `LoadImageWithCQ`, `ShowMegaPixel`, `HideMegaPixel`, `AnalyzeGrid` plus `SetMegaPixelSize` and `Pixelate`; `.asf` and `.txt` files can be run (also by dropping them); variables persist between lines
- Mac application menu (File, Edit, Grid, Console) when installed as an app
- MegaPixel: block view showing the dominant layer of each block (default 20 x 20 points), pixelation into a new grid with a live preview slider (filled blocks or one point per block), and an analysis per layer that can be saved as text

## Build

Requires Node.js.

```sh
npm install
npm run build   # creates dist/Grids.html
npm run check   # type check
npm test        # build and run the core tests
```

Open `dist/Grids.html` in a browser to run the app.

To also test against the sample file "Battersea Power Station - Grundriss":

```sh
GDF_SAMPLE=/path/to/file.gdf npm test
```

## Controls

| Action | Input |
| --- | --- |
| Undo / redo | Cmd+Z / Shift+Cmd+Z |
| Open / save | Cmd+O / Cmd+S |
| Select all on the active layer | Cmd+A |
| Add to or remove from selection | Shift+click |
| Delete selection | Delete or Backspace |
| Clear selection | Esc |
| Reset the view to 0,0 (top left) | button "Zu 0,0" or Cmd+0 |
| Zoom | Cmd+mouse wheel or slider |
| Open files and images | buttons "Öffnen" and "Bild", or drag and drop |

Ctrl works in place of Cmd. The user interface is in German.

## Project structure

| Path | Content |
| --- | --- |
| `src/core.ts` | domain model and commands, no DOM |
| `src/files.ts` | GDF import and JSON format |
| `src/image.ts` | octree color reduction, image import, MegaPixel, pixelation, analysis |
| `src/script.ts` | script parser and interpreter, no DOM |
| `src/ui.ts`, `src/page.html` | user interface |
| `test/` | tests for the core and file formats; `formen.gdf` was written by Java's `XMLEncoder` from the legacy classes |

## Roadmap

- Direct saving with full file access (optional)

## Legacy version

The original Java application is built on the [Uniwork](https://github.com/bart4223/Uniwork) library.
