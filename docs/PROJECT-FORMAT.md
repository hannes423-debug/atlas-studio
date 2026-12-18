# Project format

A project is one JSON document. Everything is optional except what you want to show; missing fields get defaults. The TypeScript definition is in [`src/core/types.ts`](../src/core/types.ts) and the loader that fills in defaults and reports problems is `normalizeProject` in [`src/core/project.ts`](../src/core/project.ts).

**Years** are integers and negative means BC: `-27` is 27 BC, `117` is AD 117. Strings like `"27 BC"` or `"AD 117"` are also accepted.
**Coordinates** are `[longitude, latitude]` or `{ "lon": …, "lat": … }`.

```jsonc
{
  "version": 1,
  "title": "The Roman Empire",
  "description": "Shown in the project panel; put sources here.",
  "timeline": { "start": -753, "end": 1453, "year": -509 },     // year = where the project opens
  "view": {
    "mode": "globe",                                           // or "flat"
    "camera": { "lon": 16, "lat": 36, "zoom": 1.5 },           // zoom 1 = whole world
    "projection": "naturalEarth"                               // flat map: naturalEarth, equalEarth, robinson, winkel3, equirectangular, mercator
  },
  "layers": {
    "borders": "auto",          // auto (historical before 2000, modern after), historical, modern, none
    "provinces": true, "cities": true, "rivers": true, "graticule": true,
    "labels": true, "yearBadge": true, "captions": true
  },
  "behaviour": {
    "zoomOnSelect": true, "dimOthers": true, "hoverInfo": true,
    "playSpeed": 40,            // years per second while the timeline plays
    "autoRotate": false
  },
  "theme": { "preset": "soft", "overrides": { "highlight": "#e0533d" } },

  "territories": [ … ],
  "markers":     [ … ],
  "routes":      [ … ],
  "events":      [ … ],
  "scenes":      [ … ]
}
```

## Territories

Areas drawn on the map. The shape can come from any combination of:

| Field | Shape source |
|---|---|
| `historical` | Names of polities in the built-in historical borders. Resolved for the current year, so the shape follows the polity through time. |
| `regions` | Modern countries by ISO 3166-1 alpha-3 code (`"ITA"`), merged into one outline. |
| `geometry` | Your own GeoJSON `Polygon` or `MultiPolygon`. |

```jsonc
{
  "id": "rome", "name": "Rome",
  "from": -509, "to": 476,                     // only shown in this period
  "historical": ["Rome", "Roman Republic", "Roman Empire", "Western Roman Empire"],
  "color": "#c2463a", "opacity": 0.45,
  "description": "…",
  "hideLabel": false,
  "states": [                                  // optional: the shape changes over time
    { "year": 1871, "regions": ["DEU"] },     // each state applies from its year on
    { "year": 1990, "geometry": { "type": "Polygon", "coordinates": [ … ] } }
  ]
}
```

The built-in historical borders are snapshots for these years (each applies until the next one): −123000, −10000, −8000, −5000, −4000, −3000, −2000, −1500, −1000, −700, −500, −400, −323, −300, −200, −100, −1, 100, 200 … 1000 (every century), 1100, 1200, 1279, 1300, 1400, 1492, 1500, 1530, 1600, 1650, 1700, 1715, 1783, 1800, 1815, 1878, 1880, 1900, 1914, 1920, 1930, 1938, 1945, 1960, 1994, 2000, 2010. The polity names in each are listed in `public/data/historical/index.json` (and from `atlas.polities(year)`).

## Markers

```jsonc
{ "id": "carthage", "name": "Carthage", "lon": 10.32, "lat": 36.85,
  "from": -814, "to": -146,
  "shape": "dot",               // dot, ring, square, diamond, star, pin
  "size": 5, "color": "#d99a2b", "pulse": false, "hideLabel": false,
  "description": "…" }
```

## Routes

Lines between places: campaigns, migrations, trade routes, family links.

```jsonc
{ "id": "hannibal", "name": "Hannibal's march",
  "points": [[-0.98, 37.6], [6.7, 45.2], [16.13, 41.31]],   // or marker ids: ["carthage", "rome"]
  "from": -218, "to": -216,     // the line grows along its path between these years
  "until": -201,                // and disappears after this year
  "style": "dashed",            // solid, dashed, dotted
  "arrow": true, "width": 2.5, "color": "#d99a2b",
  "path": "geodesic" }          // geodesic follows the earth's curvature; straight is straight on the map
```

## Events

Dated moments. They appear as dots on the timeline and as captions when the timeline plays past them. With a place, a pulsing marker shows while the caption is up.

```jsonc
{ "year": -44, "title": "Caesar assassinated", "description": "…", "lon": 12.48, "lat": 41.89 }
```

## Scenes

The steps of a presentation, in order. Present with **P** and step with the arrow keys; Export → Video records them.

```jsonc
{ "title": "The greatest extent",
  "caption": "Under Trajan, around AD 117 …",
  "year": 117,                   // animates the timeline to this year
  "mode": "flat",                // optional: switch view
  "fit": "rome",                 // frame a territory id, ISO3 code, marker id or polity name
  // or "bbox": [west, south, east, north]
  // or "camera": { "lon": 20, "lat": 40, "zoom": 2.5 }
  "padding": 0.12,
  "highlight": ["rome"],         // outline and fade the rest
  "duration": 3000,              // camera flight, ms
  "hold": 5000 }                 // how long to stay when playing or recording, ms
```

## Themes

Presets: `soft` (default), `midnight`, `atlas`, `mono`. Any token can be overridden in `theme.overrides`: `background`, `ocean`, `land`, `border`, `coast`, `highlight`, `accent`, `marker`, `route`, `text`, `font`, `headingFont`, `labelCase` (`upper`/`normal`), `glow`, `polityTint`, `palette` (array of colors for territories and polities), and more; see `ThemeTokens` in `src/core/types.ts`.
