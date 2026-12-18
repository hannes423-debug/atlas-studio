# Atlas Studio

A map studio for presentations and video essays. One accurate world map that works as a 3D globe or a flat map, with historical borders, a timeline, markers, routes, captions and presentation scenes, and with video and image export. It is built so that an AI can create a whole presentation from a request like *“a timeline of the Roman Empire”*.

![The Roman Empire example](docs/screenshot.png)

## What it does

- **Globe and flat map** in one renderer. Switching between them animates (G). Six flat projections.
- **Select to zoom**: click a country, then a province or state. The outline is highlighted and everything else fades. Esc goes back up.
- **Time**: a timeline from 123,000 BC to today. Historical borders change as you scrub or play, and project items appear and disappear by date.
- **Annotate**: markers, routes that grow along their path over time, areas you draw, territories that follow a historical state through time, and dated events that show as captions.
- **Present**: scenes are steps with a camera, a year and a caption. Press P and step with the arrow keys, fullscreen, without the interface.
- **Export**: PNG up to 8K, video (MP4 or WebM, 720p to 4K, 30 or 60 fps) of the scenes or the timeline, the project as JSON, or a share link that packs the whole project into the URL.
- **Style**: four themes (Soft, Midnight, Atlas, Mono), custom colors and fonts, frame shapes for video (16:9, 9:16, 1:1, 4:3), and behaviour settings.
- **Your own data**: projects save in the browser automatically. Import GeoJSON (polygons become territories, points become markers, lines become routes) or a project file.
- **AI-ready**: a documented [project format](docs/PROJECT-FORMAT.md), a `window.atlas` scripting API and an [AI guide](docs/AI-GUIDE.md). In the app, Project → *Copy AI instructions* gives you a prompt for any chatbot, and *Paste JSON* loads its answer.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

URL options: `?example=roman`, `?project=<url of a project JSON>`, `?present` (start in presentation mode), and `#p=…` share links.

### Keyboard

| Key | Action |
|---|---|
| Space | Play / pause the timeline |
| ← → (Shift: ×10) | Step 10 years |
| G | Globe ↔ map |
| V M R A | Select, Marker, Route, Area tools |
| Enter / double-click | Finish a route or area |
| Esc | Back: undo a point, deselect, province → country → world |
| P | Present; then ← → step scenes, H hides the controls, Esc exits |
| , . | Previous / next scene |
| + − 0 | Zoom in, out, whole world |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Delete | Delete the selected item |

## Deploy

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`. In the repository settings, set **Pages → Source** to **GitHub Actions**. Because the repository is private, Pages needs a GitHub plan that allows Pages for private repositories. Otherwise, make the repository public, or host `dist/` on any static host (Netlify, Cloudflare Pages, Vercel).

## How it is built

- `src/core/`: the map engine with no interface code. `camera.ts` holds the morphing globe/flat projection, `renderer.ts` the canvas drawing (everything in an export is drawn here), `data.ts` loads the database, `resolve.ts` works out what a project shows at a given year, `project.ts` checks and stores projects, and `theme.ts` holds the themes.
- `src/app/`: `studio.ts` (state, interaction, animation, scenes), `recorder.ts` (video), `api.ts` (`window.atlas`).
- `src/ui/`: the interface (plain TypeScript and DOM, no framework).
- `public/data/`: the built-in database (TopoJSON), produced by `scripts/build-data.mjs`.
- `public/examples/`: example projects.

Rendering is Canvas 2D with [d3-geo](https://github.com/d3/d3-geo). Detail switches between three resolutions with zoom, and provinces load per country when needed.

### Rebuilding the data

```sh
git clone --depth 1 https://github.com/nvkelso/natural-earth-vector ne   # or download the geojson/ files you need
git clone --depth 1 https://github.com/aourednik/historical-basemaps hb
npm run build:data -- ne/geojson hb
```

## Data sources and licences

| Data | Source | Licence |
|---|---|---|
| Countries, provinces, cities, lakes, rivers | [Natural Earth](https://www.naturalearthdata.com/) 1:110m, 1:50m, 1:10m | Public domain |
| Historical borders, 123,000 BC – 2010 | [historical-basemaps](https://github.com/aourednik/historical-basemaps) by André Ourednik | GPL-3.0 (see `public/data/historical/LICENSE`) |

Historical borders are approximate, and the dataset itself is a work in progress. Check them against other sources before using them in academic work.

The application code has no licence yet; choose one before you publish or share the code.
