/**
 * Works out what a project shows at a given year: territory shapes, visible markers and route progress.
 */
import type { Feature, Geometry } from 'geojson';
import { makeRegion, mergeRegions, type Detail, type MapData, type Region } from './data';
import type { Marker, Project, Route, Territory, TerritoryShape, Year } from './types';
import { inRange } from './time';
import { colorFor } from './theme';

export interface ResolvedTerritory {
  territory: Territory;
  region: Region;
  color: string;
}

export interface ResolvedRoute {
  route: Route;
  /** 0–1, how much of the route is drawn. */
  progress: number;
}

const shapeCache = new Map<string, Region | null>();

export function clearShapeCache(): void {
  shapeCache.clear();
}

function shapeAt(t: Territory, year: Year): TerritoryShape | null {
  if (!inRange(year, t.from, t.to)) return null;
  let shape: TerritoryShape = t;
  for (const s of t.states ?? []) if (s.year <= year) shape = s;
  if (t.states?.length && year < t.states[0].year && !t.historical && !t.regions && !t.geometry) return null;
  return shape;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Finds polities in a snapshot by name (exact, case-insensitive). */
export function findPolities(detail: Detail, names: string[]): Region[] {
  const want = new Set(names.map(norm));
  return detail.regions.filter((r) => want.has(norm(r.name)));
}

export function resolveTerritories(project: Project, data: MapData, year: Year, palette: string[]): ResolvedTerritory[] {
  const out: ResolvedTerritory[] = [];
  const snap = data.snapshotFor(year);
  const hist = data.historicalNow(year);
  const countries = data.countries['50m'] ?? data.countries['110m'];
  for (const t of project.territories) {
    const shape = shapeAt(t, year);
    if (!shape) continue;
    const stateIdx = t.states ? t.states.filter((s) => s.year <= year).length : 0;
    const key = `${t.id}|${stateIdx}|${shape.historical ? snap?.year : ''}|${shape.regions ? (countries === data.countries['50m'] ? 50 : 110) : ''}|${hist ? 1 : 0}|${JSON.stringify(shape).length}`;
    let region = shapeCache.get(key);
    if (region === undefined) {
      region = buildShape(t, shape, hist, countries);
      // Only cache complete results (historical data may still be loading).
      if (!shape.historical || hist) shapeCache.set(key, region);
    }
    if (region) out.push({ territory: t, region, color: t.color ?? colorFor(t.name, palette) });
  }
  return out;
}

function buildShape(t: Territory, shape: TerritoryShape, hist: Detail | null, countries: Detail | null): Region | null {
  const geoms: Geometry[] = [];
  if (shape.historical && hist) {
    const found = findPolities(hist, shape.historical);
    if (found.length) geoms.push(mergeRegions(hist, found));
  }
  if (shape.regions && countries) {
    const found = countries.regions.filter((r) => shape.regions!.includes(r.id) || shape.regions!.includes((r.props.iso ?? '').toUpperCase()));
    if (found.length) geoms.push(mergeRegions(countries, found));
  }
  if (shape.geometry) geoms.push(shape.geometry);
  if (!geoms.length) return null;
  const coords: any[] = [];
  for (const g of geoms) {
    if (g.type === 'Polygon') coords.push(g.coordinates);
    else if (g.type === 'MultiPolygon') coords.push(...g.coordinates);
  }
  const f: Feature<Geometry, any> = { type: 'Feature', properties: { territory: t.id }, geometry: { type: 'MultiPolygon', coordinates: coords } };
  return makeRegion(`t:${t.id}`, t.id, t.name, 'territory', f);
}

export function visibleMarkers(project: Project, year: Year): Marker[] {
  return project.markers.filter((m) => inRange(year, m.from, m.to));
}

export function resolveRoutes(project: Project, year: Year): ResolvedRoute[] {
  const out: ResolvedRoute[] = [];
  for (const r of project.routes) {
    if (r.until != null && year > r.until) continue;
    if (r.from != null && year < r.from) continue;
    let progress = 1;
    if (r.from != null && r.to != null && r.to > r.from) progress = Math.max(0, Math.min(1, (year - r.from) / (r.to - r.from)));
    out.push({ route: r, progress });
  }
  return out;
}
