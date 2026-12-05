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
| Open files | button or drag and drop |

Ctrl works in place of Cmd. The user interface is in German.

## Project structure

| Path | Content |
| --- | --- |
| `src/core.ts` | domain model and commands, no DOM |
| `src/files.ts` | GDF import and JSON format |
| `src/ui.ts`, `src/page.html` | user interface |
| `test/` | tests for the core and file formats; `formen.gdf` was written by Java's `XMLEncoder` from the legacy classes |

## Roadmap

- Image import with and without color quantization
- MegaPixel pixelation and grid analysis
- Scripts, compatible with the old commands (e.g. `Grid.SetGridDistance 2`)
- Mac application menu

## Legacy version

The original Java application is built on the [Uniwork](https://github.com/bart4223/Uniwork) library.
