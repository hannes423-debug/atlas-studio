/**
 * Creating, checking and storing projects. `normalizeProject` accepts loose input (missing fields,
 * missing ids, years as strings like "27 BC") so that hand-written or AI-written files just work,
 * and returns a list of warnings about anything it had to fix or ignore.
 */
import type { Project, Marker, Route, Territory, TimelineEvent, Scene, LonLat } from './types';
import { parseYear } from './time';
import { THEMES } from './theme';

export function emptyProject(): Project {
  return {
    version: 1,
    title: 'Untitled map',
    timeline: { start: -3000, end: 2025, year: 2025 },
    view: { mode: 'globe', camera: { lon: 15, lat: 25, zoom: 1 }, projection: 'naturalEarth' },
    layers: { borders: 'auto', provinces: true, cities: true, rivers: true, graticule: true, labels: true, yearBadge: true, captions: true },
    behaviour: { zoomOnSelect: true, dimOthers: true, hoverInfo: true, playSpeed: 50, autoRotate: false },
    theme: { preset: 'soft' },
    territories: [],
    markers: [],
    routes: [],
    events: [],
    scenes: [],
  };
}

let counter = 0;
export function uid(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36).slice(-4)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function slug(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 40);
}

function year(v: unknown, warn: (m: string) => void, where: string): number | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  if (typeof v === 'string') {
    const y = parseYear(v);
    if (y != null) return y;
  }
  warn(`${where}: could not read year ${JSON.stringify(v)}`);
  return undefined;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

function point(v: any): LonLat | null {
  if (Array.isArray(v) && v.length >= 2) {
    const lon = num(v[0]);
    const lat = num(v[1]);
    if (lon != null && lat != null) return [lon, lat];
  }
  if (v && typeof v === 'object') {
    const lon = num(v.lon ?? v.lng ?? v.longitude);
    const lat = num(v.lat ?? v.latitude);
    if (lon != null && lat != null) return [lon, lat];
  }
  return null;
}

function uniqueIds<T extends { id: string }>(items: T[], prefix: string, nameOf: (x: T) => string | undefined): T[] {
  const seen = new Set<string>();
  for (const it of items) {
    let id = it.id ? String(it.id) : slug(nameOf(it) ?? '') || uid(prefix);
    while (seen.has(id)) id = `${id}-2`;
    seen.add(id);
    it.id = id;
  }
  return items;
}

export interface Normalized {
  project: Project;
  warnings: string[];
}

export function normalizeProject(input: any): Normalized {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  const p = emptyProject();
  if (!input || typeof input !== 'object') {
    warn('Project is not an object; started an empty project.');
    return { project: p, warnings };
  }
  if (typeof input.title === 'string') p.title = input.title;
  if (typeof input.description === 'string') p.description = input.description;
  if (typeof input.author === 'string') p.author = input.author;

  const tl = input.timeline ?? {};
  p.timeline.start = year(tl.start, warn, 'timeline.start') ?? p.timeline.start;
  p.timeline.end = year(tl.end, warn, 'timeline.end') ?? p.timeline.end;
  if (p.timeline.end < p.timeline.start) [p.timeline.start, p.timeline.end] = [p.timeline.end, p.timeline.start];
  p.timeline.year = year(tl.year, warn, 'timeline.year') ?? p.timeline.start;

  const view = input.view ?? {};
  if (view.mode === 'flat' || view.mode === 'globe') p.view.mode = view.mode;
  if (view.projection) p.view.projection = view.projection;
  if (view.camera) {
    p.view.camera = {
      lon: num(view.camera.lon) ?? p.view.camera.lon,
      lat: num(view.camera.lat) ?? p.view.camera.lat,
      zoom: num(view.camera.zoom) ?? p.view.camera.zoom,
    };
  }
  Object.assign(p.layers, pick(input.layers, p.layers));
  Object.assign(p.behaviour, pick(input.behaviour, p.behaviour));
  if (input.theme) {
    const preset = typeof input.theme === 'string' ? input.theme : input.theme.preset;
    if (preset && THEMES[String(preset).toLowerCase()]) p.theme.preset = String(preset).toLowerCase();
    else if (preset) warn(`theme: unknown preset "${preset}", using soft. Presets: ${Object.keys(THEMES).join(', ')}`);
    if (input.theme.overrides) p.theme.overrides = input.theme.overrides;
  }

  p.territories = uniqueIds(
    arr(input.territories).map((t: any, i: number): Territory => {
      const where = `territories[${i}]`;
      const out: Territory = {
        id: t.id,
        name: String(t.name ?? t.title ?? `Territory ${i + 1}`),
        from: year(t.from, warn, where),
        to: year(t.to, warn, where),
        color: t.color,
        opacity: num(t.opacity),
        description: t.description,
        hideLabel: !!t.hideLabel,
        ...shape(t),
      };
      if (Array.isArray(t.states)) {
        out.states = t.states
          .map((s: any, j: number) => ({ year: year(s.year, warn, `${where}.states[${j}]`) ?? 0, ...shape(s) }))
          .sort((a: any, b: any) => a.year - b.year);
      }
      if (!out.historical && !out.regions && !out.geometry && !out.states?.length) warn(`${where} "${out.name}" has no shape (historical, regions, geometry or states).`);
      return out;
    }),
    'territory',
    (t) => t.name,
  );

  p.markers = uniqueIds(
    arr(input.markers)
      .map((m: any, i: number): Marker | null => {
        const where = `markers[${i}]`;
        const pt = point(m.coordinates ?? m.position ?? m);
        if (!pt) {
          warn(`${where} "${m.name ?? ''}" has no lon/lat; skipped.`);
          return null;
        }
        return {
          id: m.id,
          name: String(m.name ?? m.title ?? ''),
          lon: pt[0],
          lat: pt[1],
          from: year(m.from, warn, where),
          to: year(m.to, warn, where),
          color: m.color,
          shape: m.shape,
          size: num(m.size),
          description: m.description,
          hideLabel: !!m.hideLabel,
          pulse: !!m.pulse,
        };
      })
      .filter((m): m is Marker => !!m),
    'marker',
    (m) => m.name,
  );

  const markerById = new Map(p.markers.map((m) => [m.id, m]));
  p.routes = uniqueIds(
    arr(input.routes ?? input.lines)
      .map((r: any, i: number): Route | null => {
        const where = `routes[${i}]`;
        // Points may be [lon, lat] pairs, {lon, lat} objects or marker ids.
        const pts = arr(r.points ?? r.coordinates ?? r.path)
          .map((x: any) => (typeof x === 'string' ? (markerById.get(x) ? ([markerById.get(x)!.lon, markerById.get(x)!.lat] as LonLat) : null) : point(x)))
          .filter((x): x is LonLat => !!x);
        if (pts.length < 2) {
          warn(`${where} "${r.name ?? ''}" needs at least two points; skipped.`);
          return null;
        }
        return {
          id: r.id,
          name: r.name,
          points: pts,
          from: year(r.from, warn, where),
          to: year(r.to, warn, where),
          until: year(r.until, warn, where),
          color: r.color,
          width: num(r.width),
          style: r.style,
          arrow: r.arrow !== false,
          path: r.path === 'straight' ? 'straight' : 'geodesic',
          description: r.description,
        };
      })
      .filter((r): r is Route => !!r),
    'route',
    (r) => r.name,
  );

  p.events = uniqueIds(
    arr(input.events)
      .map((e: any, i: number): TimelineEvent | null => {
        const y = year(e.year ?? e.date, warn, `events[${i}]`);
        if (y == null) return null;
        const pt = point(e.coordinates ?? e);
        return { id: e.id, year: y, title: String(e.title ?? e.name ?? ''), description: e.description, lon: pt?.[0], lat: pt?.[1] };
      })
      .filter((e): e is TimelineEvent => !!e)
      .sort((a, b) => a.year - b.year),
    'event',
    (e) => e.title,
  );

  p.scenes = uniqueIds(
    arr(input.scenes).map((s: any, i: number): Scene => ({
      id: s.id,
      title: s.title,
      caption: s.caption ?? s.text,
      year: year(s.year, warn, `scenes[${i}]`),
      mode: s.mode === 'flat' || s.mode === 'globe' ? s.mode : undefined,
      camera: s.camera,
      fit: s.fit,
      bbox: s.bbox,
      padding: num(s.padding),
      highlight: s.highlight ? arr(s.highlight).map(String) : undefined,
      duration: num(s.duration),
      hold: num(s.hold),
    })),
    'scene',
    (s) => s.title,
  );

  if (p.timeline.year < p.timeline.start || p.timeline.year > p.timeline.end) p.timeline.year = p.timeline.start;
  return { project: p, warnings };
}

function arr(v: any): any[] {
  return Array.isArray(v) ? v : [];
}

function pick<T extends object>(src: any, template: T): Partial<T> {
  const out: any = {};
  if (!src || typeof src !== 'object') return out;
  for (const k of Object.keys(template)) if (k in src && typeof src[k] === typeof (template as any)[k]) out[k] = src[k];
  return out;
}

function shape(s: any) {
  const out: { historical?: string[]; regions?: string[]; geometry?: any } = {};
  if (s.historical) out.historical = arr(s.historical).map(String);
  if (s.regions ?? s.countries) out.regions = arr(s.regions ?? s.countries).map((x: any) => String(x).toUpperCase());
  if (s.geometry) out.geometry = s.geometry.type === 'Feature' ? s.geometry.geometry : s.geometry;
  return out;
}

// ---- Local storage -----------------------------------------------------------------------------------

const KEY = 'atlas-studio:projects';
const CURRENT = 'atlas-studio:current';

export interface StoredProject {
  id: string;
  title: string;
  updated: number;
  project: Project;
}

export function listStored(): StoredProject[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as StoredProject[]).sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

export function saveStored(id: string, project: Project): void {
  const all = listStored().filter((x) => x.id !== id);
  all.unshift({ id, title: project.title, updated: Date.now(), project });
  localStorage.setItem(KEY, JSON.stringify(all.slice(0, 50)));
  localStorage.setItem(CURRENT, id);
}

export function deleteStored(id: string): void {
  localStorage.setItem(KEY, JSON.stringify(listStored().filter((x) => x.id !== id)));
}

export function currentStoredId(): string | null {
  return localStorage.getItem(CURRENT);
}

// ---- Share links: the project compressed into the URL hash ------------------------------------------

export async function encodeShare(project: Project): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(project));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeShare(s: string): Promise<any> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(stream).text());
}

export function download(filename: string, data: Blob | string, type = 'application/json'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function fileSafe(s: string): string {
  return slug(s) || 'map';
}
