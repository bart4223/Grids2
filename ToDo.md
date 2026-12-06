# Grids – ToDo

Status as of 2026-12-05

## Milestones

| Milestone | Goal | Phase | Status |
|---|---|---|---|
| M1 Draw | Draw on grids in several windows | 1 | ✅ Done |
| M2 Files | Old and new documents can be opened, saved and exported | 2 | ✅ Done |
| M3 Pixelate | An image can be imported and pixelated | 3 | ✅ Done |
| M4 Mac app | Old scripts run in the installed app | 4 | ⬜ Open (dock icon done early) |
| M5 Direct save | Files can be overwritten in place | 5 | ⬜ Optional |

## Phase 1 – Drawing ✅

- [x] Domain core with tests
- [x] Multiple grid windows
- [x] Layers (color, new, remove, order, clear)
- [x] Point, line, square, rectangle, ellipse, circle
- [x] Select, move, delete
- [x] Grid lines and zoom
- [x] Reset the view to 0,0 (top left)
- [x] Undo and redo

## Phase 2 – Files ✅

- [x] Import points and layers from old GDF files
- [x] Own JSON format (`*.grids.json`)
- [x] Save as download
- [x] Test opening (GDF, JSON) and saving in the installed Mac app
- [x] GDF import for lines, rectangles, squares, ellipses and circles
- [x] PNG export with selectable size

## Phase 3 – Images ✅

- [x] Image import (1 pixel = 1 point, 1 color = 1 layer)
- [x] Color reduction with octree quantization (old default: 42)
- [x] Draw only the visible area, for large images (imports up to 2 million points, grid up to 8192 × 8192)
- [x] MegaPixel pixelation (default block 20 × 20, color of the dominant layer)
- [x] Analysis of the dominant layer per MegaPixel

## Phase 4 – Scripts and Mac app ⬜

- [ ] Script runner with `//` comments
- [ ] `Grid.ShowGrid`, `Grid.HideGrid`, `Grid.SetGridDistance`
- [ ] `Grid.SetCurrentGrid`
- [ ] `Grid.LoadImageWithCQ`
- [ ] `Grid.ShowMegaPixel`, `Grid.HideMegaPixel`
- [ ] `Grid.AnalyzeGrid`
- [x] Dock icon
- [ ] Mac application menu
- [ ] Install as Mac app and verify

## Phase 5 – Optional ⬜

- [ ] Direct reading and writing of files (needs full file access)

## Not planned for now

- GOF export
- Separate console window
