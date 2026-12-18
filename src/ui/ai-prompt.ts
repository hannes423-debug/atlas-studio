/** Instructions a user can paste into any AI chat so it writes a valid project file. */
export const AI_PROMPT = `You are writing a project file for Atlas Studio, a map app for presentations and video essays.
Reply with ONE JSON object only (no comments). Use real, accurate coordinates and dates.

Years are integers; negative = BC (-27 is 27 BC). Coordinates are [longitude, latitude] or {"lon","lat"}.

{
  "title": "string",
  "description": "string",
  "timeline": { "start": -753, "end": 476, "year": -753 },
  "view": { "mode": "globe" | "flat", "camera": { "lon": 12, "lat": 42, "zoom": 2.5 } },
  "theme": { "preset": "soft" | "midnight" | "atlas" | "mono" },
  "behaviour": { "playSpeed": 25 },   // years per second when the timeline plays

  "territories": [{
    "id": "rome", "name": "Rome", "color": "#c0392b", "from": -509, "to": 476,
    // the shape, any of:
    "historical": ["Roman Republic", "Roman Empire", "Rome"],  // names in the built-in historical borders, followed through time
    "regions": ["ITA", "GRC"],                                 // modern countries, ISO 3166 alpha-3
    "geometry": { GeoJSON Polygon or MultiPolygon },           // your own shape
    "states": [{ "year": 117, "geometry": {...} }]             // optional: shape changes, each applies from its year on
  }],
  "markers": [{ "id": "carthage", "name": "Carthage", "lon": 10.32, "lat": 36.85, "from": -814, "to": -146,
               "shape": "dot|ring|square|diamond|star|pin", "color": "#hex", "pulse": false, "description": "..." }],
  "routes": [{ "id": "hannibal", "name": "Hannibal's march", "points": [[-0.98, 37.6], [2.2, 41.4], [6.9, 45.1], [9.2, 45.5]],
              "from": -218, "to": -217, "until": -200,   // grows from "from" to "to", disappears after "until"
              "style": "solid|dashed|dotted", "arrow": true, "color": "#hex", "width": 2 }],
  "events": [{ "year": -44, "title": "Caesar assassinated", "description": "...", "lon": 12.48, "lat": 41.89 }],
  "scenes": [{ "title": "Rome at its height", "caption": "1–3 sentences shown on screen", "year": 117,
              "fit": "rome",                          // territory id, ISO3 country code, marker id or historical polity name
              // or "camera": { "lon": 20, "lat": 40, "zoom": 2.5 }, or "bbox": [west, south, east, north]
              "highlight": ["rome"], "mode": "flat", "duration": 2500, "hold": 4000 }]
}

Rules:
- Prefer "historical" names for real states. The built-in borders are snapshots for these years
  (each applies until the next one):
  -123000 -10000 -8000 -5000 -4000 -3000 -2000 -1500 -1000 -700 -500 -400 -323 -300 -200 -100 -1 100 200 300 400 500 600 700 800 900 1000 1100 1200 1279 1300 1400 1492 1500 1530 1600 1650 1700 1715 1783 1800 1815 1878 1880 1900 1914 1920 1930 1938 1945 1960 1994 2000 2010
  Names differ between years (e.g. "Rome", "Roman Republic", "Roman Empire", "Eastern Roman Empire", "Byzantine Empire"), so list every variant. Unknown names are ignored.
- Use "geometry" when you need a shape at a year with no snapshot or a polity not in the data.
- Scenes are the steps of the presentation, in order. Give each a short title and caption.
- Keep ids short, lowercase, unique.`;
