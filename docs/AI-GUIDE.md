# Building maps with an AI

Atlas Studio is designed so that an AI assistant can build a complete map presentation from a request such as:

> “Create a timeline of the Roman Empire from the founding of the Republic to the fall of Constantinople, with the Punic Wars and the main barbarian invasions.”

There are three ways for an AI to do this, from simplest to most direct.

## 1. Write a project file (works with any AI)

The AI writes one JSON document in the [project format](PROJECT-FORMAT.md). You load it in one of these ways:

- **Paste it**: Project tab → **Paste JSON**. Text around the JSON (explanations, code fences) is ignored.
- **Open it**: save it as `something.atlas.json` and use Project → **Import**.
- **Link to it**: host the file anywhere and open `…/atlas-studio/?project=https://example.com/rome.json`.

In the app, Project → **Copy AI instructions** copies a compact version of the format that you can paste into any chat before your request. If the AI can read this repository, point it at this file and [PROJECT-FORMAT.md](PROJECT-FORMAT.md) instead.

### How an AI should approach a request

1. **Pick the time span** (`timeline.start`, `timeline.end`). Negative years are BC.
2. **Territories first.** For real historical states, use `historical` with *every* name the polity has in the built-in data across the period (names change between snapshots: `Rome`, `Roman Republic`, `Roman Empire`, `Western Roman Empire`…). Call `atlas.polities(year)` or read `public/data/historical/index.json` to see the exact names per snapshot. Use `geometry` for shapes the data doesn't have, and `regions` (ISO alpha-3 codes) for modern countries.
3. **Markers** for cities, battles and sites, with `from`/`to` so they appear at the right time.
4. **Routes** for movements: campaigns, migrations, trade. `from` → `to` makes the line grow over those years; `until` removes it later.
5. **Events** for dated moments on the timeline. They show as captions while the timeline plays.
6. **Scenes** for the presentation itself: 5–12 steps, each with a year, a framing (`fit` a territory/country/polity, a `bbox`, or a `camera`) and a short caption. Scenes are what you step through with the arrow keys and what gets recorded to video.

### Accuracy

- Coordinates are `[longitude, latitude]`. Check them; swapped coordinates are the most common error.
- The built-in historical borders are approximate (see the dataset's own warning). For a scholarly piece, supply your own `geometry` from a source you trust and cite it in `description`.
- When dates are disputed, say so in the description or caption rather than inventing precision.

## 2. Drive the page with `window.atlas` (AI with browser control)

An AI that controls a browser (or a person in the developer console) can build a map step by step. Every change goes through undo and saves automatically.

```js
atlas.help()                                   // list of commands
await atlas.load({ title: 'Rome', timeline: { start: -509, end: 476 } })
atlas.polities(117)                            // names available in the borders for AD 117
atlas.addTerritory({ id: 'rome', name: 'Rome', historical: ['Roman Republic', 'Roman Empire', 'Rome'], color: '#c2463a' })
atlas.addMarker({ name: 'Carthage', lon: 10.32, lat: 36.85, to: -146 })
atlas.addRoute({ name: "Hannibal's march", points: [[-0.98, 37.6], [6.7, 45.2], [16.13, 41.31]], from: -218, to: -216 })
atlas.addEvent({ year: -44, title: 'Caesar assassinated', lon: 12.48, lat: 41.89 })
atlas.addScene({ title: 'The greatest extent', year: 117, fit: 'rome', caption: '…' })
await atlas.setYear(117, 1500)                 // animate to AD 117 over 1.5 s
await atlas.fit('rome')
atlas.present()                                // fullscreen presentation
await atlas.record({ mode: 'scenes', width: 1920 })  // download a video of all scenes
atlas.getProject()                             // the finished project as JSON
```

Methods accept loose input: years as `"27 BC"`, points as `{lon, lat}`, missing ids. Anything that had to be fixed or ignored is reported as a console warning (and returned from `load` / `merge`).

| Method | What it does |
|---|---|
| `load(projectOrUrl)` | Replace the project. Returns warnings. |
| `merge(partial)` | Add territories, markers, routes, events and scenes to the current project. |
| `getProject()` | The current project as plain JSON. |
| `setYear(y, ms?)` / `play()` / `pause()` | Time. |
| `flyTo({lon, lat, zoom}, ms?)` / `fit(target, ms?)` | Camera. `target` is a territory id, marker id, ISO3 code or polity name. |
| `select(target)` | Select and highlight (`null` clears). |
| `setMode('globe' \| 'flat')` | Switch view (animated). |
| `addMarker` / `addRoute` / `addTerritory` / `addEvent` / `addScene` | Add one item; returns it with its id. |
| `update(id, patch)` / `remove(id)` | Change or delete any item by id. |
| `scene(i)` / `next()` / `prev()` / `present(on?)` | Presentation. |
| `polities(year?)` / `snapshots()` / `countries()` | What the built-in data contains. |
| `setTheme('soft' \| 'midnight' \| 'atlas' \| 'mono' \| {tokens})` | Style. |
| `exportPNG(width?)` / `exportJSON()` / `shareLink()` | Output. |
| `record({mode: 'scenes' \| 'timeline', width, fps})` | Record a video and download it. |

## 3. Edit the repository (AI with code access)

An AI working in this repository (like Claude Code) can add projects to `public/examples/` and register them in `src/examples.ts`, so they appear under Project → Open → Examples and at `?example=<name>`. Validate a project by loading it in the dev server (`npm run dev`) and checking the console for warnings.
