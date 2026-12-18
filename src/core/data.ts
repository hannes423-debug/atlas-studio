/**
 * Loads the built-in map database (public/data) and prepares it for drawing and picking.
 */
import { feature, mesh, merge } from 'topojson-client';
import { geoArea, geoBounds, geoCentroid, geoDistance } from 'd3-geo';
import type { Feature, FeatureCollection, Geometry, MultiLineString, MultiPolygon, Polygon } from 'geojson';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { LonLat, Year } from './types';

const BASE = `${import.meta.env.BASE_URL}data/`;

export type RegionKind = 'country' | 'province' | 'polity' | 'territory';

export interface Region {
  /** Unique key: "c:ITA", "p:ITA-123", "h:Roman Empire", "t:<territory id>" */
  key: string;
  id: string;
  name: string;
  kind: RegionKind;
  feature: Feature<Geometry, any>;
  center: LonLat;
  /** Angular radius in radians of a circle around `center` that contains the region. */
  radius: number;
  labelAt: LonLat;
  /** Spherical area in steradians. */
  area: number;
  bbox: [number, number, number, number];
  props: Record<string, any>;
}

export interface Detail {
  regions: Region[];
  borders: MultiLineString;
  coast: MultiLineString;
  topo: Topology;
  geoms: any[];
}

/** Dissolves several regions of one detail level into a single outline (no internal borders). */
export function mergeRegions(d: Detail, regions: Region[]): MultiPolygon {
  const geoms = regions.flatMap((r) => (r.props.__gi as number[]).map((i) => d.geoms[i]));
  return merge(d.topo, geoms);
}

export interface Snapshot {
  year: Year;
  file: string;
  polities: string[];
}

export interface Place {
  name: string;
  lon: number;
  lat: number;
  pop: number;
  rank: number;
  country: string;
  capital: number;
}

async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
}

/** Precomputes everything the renderer and picker need about a region. */
export function makeRegion(key: string, id: string, name: string, kind: RegionKind, f: Feature<Geometry, any>, labelAt?: LonLat): Region {
  const largest = largestPart(f.geometry);
  const center = geoCentroid(largest ?? f) as LonLat;
  const b = geoBounds(f as any);
  let radius = 0;
  const corners: LonLat[] = [
    [b[0][0], b[0][1]],
    [b[1][0], b[0][1]],
    [b[0][0], b[1][1]],
    [b[1][0], b[1][1]],
    [(b[0][0] + b[1][0]) / 2, b[0][1]],
    [(b[0][0] + b[1][0]) / 2, b[1][1]],
  ];
  for (const c of corners) radius = Math.max(radius, geoDistance(center, c));
  if (b[0][0] > b[1][0]) radius = Math.max(radius, Math.PI / 2); // crosses the antimeridian
  return {
    key,
    id,
    name,
    kind,
    feature: f,
    center,
    radius: Math.min(Math.PI, radius + 0.01),
    labelAt: labelAt && Number.isFinite(labelAt[0]) ? labelAt : (geoCentroid((largest ?? f) as any) as LonLat),
    area: geoArea(f as any),
    bbox: [b[0][0], b[0][1], b[1][0], b[1][1]],
    props: f.properties ?? {},
  };
}

/** The largest polygon of a (multi)polygon, as a Feature. Used for label placement and centering. */
export function largestPart(g: Geometry | null): Feature<Polygon> | null {
  if (!g) return null;
  if (g.type === 'Polygon') return { type: 'Feature', properties: {}, geometry: g };
  if (g.type !== 'MultiPolygon') return null;
  let best: Polygon | null = null;
  let bestArea = -1;
  for (const coords of (g as MultiPolygon).coordinates) {
    const p: Polygon = { type: 'Polygon', coordinates: coords };
    const a = geoArea(p);
    if (a < 2 * Math.PI && a > bestArea) {
      bestArea = a;
      best = p;
    }
  }
  return best ? { type: 'Feature', properties: {}, geometry: best } : null;
}

/**
 * Turns a TopoJSON object into regions. Features that share a key (a polity split into several
 * records) are dissolved into one region.
 */
function toDetail(
  topo: Topology,
  objectName: string,
  keyOf: (props: any) => string | null,
  build: (f: Feature<Geometry, any>) => Region | null,
): Detail {
  const obj = topo.objects[objectName] as GeometryCollection;
  const groups = new Map<string, number[]>();
  obj.geometries.forEach((g: any, i) => {
    if (!g.type || g.type === null) return;
    const k = keyOf(g.properties ?? {});
    if (!k) return;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  });
  const regions: Region[] = [];
  for (const idx of groups.values()) {
    const first = obj.geometries[idx[0]] as any;
    const geometry: Geometry =
      idx.length === 1
        ? (feature(topo, first) as any).geometry
        : merge(topo, idx.map((i) => obj.geometries[i]) as any);
    if (!geometry) continue;
    const r = build({ type: 'Feature', properties: { ...(first.properties ?? {}) }, geometry });
    if (!r) continue;
    r.props.__gi = idx;
    regions.push(r);
  }
  return {
    regions,
    borders: mesh(topo, obj, (a, b) => a !== b),
    coast: mesh(topo, obj, (a, b) => a === b),
    topo,
    geoms: obj.geometries,
  };
}

export class MapData {
  countries: Record<'110m' | '50m' | '10m', Detail | null> = { '110m': null, '50m': null, '10m': null };
  water: { lakes: FeatureCollection; rivers: FeatureCollection } | null = null;
  places: Place[] = [];
  snapshots: Snapshot[] = [];
  private historical = new Map<Year, Promise<Detail>>();
  private historicalReady = new Map<Year, Detail>();
  private admin1 = new Map<string, Promise<Detail | null>>();
  private admin1Ready = new Map<string, Detail | null>();
  private admin1Index: Record<string, number> = {};
  onLoad: () => void = () => {};

  async init(): Promise<void> {
    const [c110, hist, a1] = await Promise.all([
      getJSON<Topology>('countries-110m.json'),
      getJSON<{ snapshots: Snapshot[] }>('historical/index.json'),
      getJSON<Record<string, number>>('admin1/index.json'),
    ]);
    this.countries['110m'] = this.countryDetail(c110);
    this.snapshots = hist.snapshots;
    this.admin1Index = a1;
    // The rest loads in the background; the map redraws as each part arrives.
    getJSON<Topology>('countries-50m.json').then((t) => {
      this.countries['50m'] = this.countryDetail(t);
      this.onLoad();
      return getJSON<Topology>('countries-10m.json');
    }).then((t) => {
      this.countries['10m'] = this.countryDetail(t);
      this.onLoad();
    });
    getJSON<Topology>('water.json').then((t) => {
      this.water = {
        lakes: feature(t, t.objects.lakes as GeometryCollection) as unknown as FeatureCollection,
        rivers: feature(t, t.objects.rivers as GeometryCollection) as unknown as FeatureCollection,
      };
      this.onLoad();
    });
    getJSON<{ rows: any[][] }>('places.json').then((p) => {
      this.places = p.rows.map(([name, lon, lat, pop, rank, country, capital]) => ({ name, lon, lat, pop, rank, country, capital }));
      this.onLoad();
    });
  }

  private countryDetail(topo: Topology): Detail {
    return toDetail(topo, 'countries', (p) => p.id, (f) => {
      const p = f.properties;
      return makeRegion(`c:${p.id}`, p.id, p.name, 'country', f, [p.lx, p.ly]);
    });
  }

  /** Best country detail available for a zoom level. */
  countriesFor(zoom: number, fast: boolean): Detail {
    const want = fast ? (zoom > 6 ? '50m' : '110m') : zoom > 7 ? '10m' : zoom > 2.2 ? '50m' : '110m';
    const order = want === '10m' ? ['10m', '50m', '110m'] : want === '50m' ? ['50m', '110m'] : ['110m'];
    for (const k of order) {
      const d = this.countries[k as '110m'];
      if (d) return d;
    }
    return this.countries['110m']!;
  }

  country(id: string): Region | undefined {
    const d = this.countries['50m'] ?? this.countries['110m'];
    return d?.regions.find((r) => r.id === id) ?? this.countries['110m']?.regions.find((r) => r.id === id);
  }

  /** The snapshot that applies to a year: the latest one at or before it. */
  snapshotFor(year: Year): Snapshot | null {
    if (!this.snapshots.length) return null;
    let s = this.snapshots[0];
    for (const x of this.snapshots) if (x.year <= year) s = x;
    return s;
  }

  historicalNow(year: Year): Detail | null {
    const s = this.snapshotFor(year);
    if (!s) return null;
    const ready = this.historicalReady.get(s.year);
    if (ready) return ready;
    this.loadHistorical(s.year);
    // While loading, keep showing the nearest loaded snapshot so the map never goes blank.
    let best: Detail | null = null;
    let bestD = Infinity;
    for (const [y, d] of this.historicalReady) {
      if (Math.abs(y - s.year) < bestD) {
        bestD = Math.abs(y - s.year);
        best = d;
      }
    }
    return best;
  }

  loadHistorical(year: Year): Promise<Detail> {
    let p = this.historical.get(year);
    if (!p) {
      const s = this.snapshots.find((x) => x.year === year);
      if (!s) return Promise.reject(new Error(`No snapshot for ${year}`));
      p = getJSON<Topology>(`historical/${s.file}`).then((topo) => {
        const d = toDetail(topo, 'polities', (p) => p.name || null, (f) => {
          const name = f.properties.name as string;
          return makeRegion(`h:${name}`, name, name, 'polity', f);
        });
        this.historicalReady.set(year, d);
        this.onLoad();
        return d;
      });
      this.historical.set(year, p);
    }
    return p;
  }

  /** Loads the snapshots around a year so scrubbing the timeline is smooth. */
  prefetchAround(year: Year): void {
    const i = this.snapshots.findIndex((s) => s.year > year);
    const idx = i === -1 ? this.snapshots.length - 1 : Math.max(0, i - 1);
    for (const j of [idx, idx + 1, idx - 1]) {
      const s = this.snapshots[j];
      if (s) this.loadHistorical(s.year).catch(() => {});
    }
  }

  hasProvinces(country: string): boolean {
    return (this.admin1Index[country] ?? 0) > 1;
  }

  provinces(country: string): Detail | null {
    if (this.admin1Ready.has(country)) return this.admin1Ready.get(country) ?? null;
    if (!this.admin1.has(country) && this.hasProvinces(country)) {
      this.admin1.set(
        country,
        getJSON<Topology>(`admin1/${country}.json`)
          .then((topo) => {
            const d = toDetail(topo, 'admin1', (p) => p.id, (f) => {
              const p = f.properties;
              return makeRegion(`p:${p.id}`, p.id, p.name, 'province', f, [p.lx, p.ly]);
            });
            this.admin1Ready.set(country, d);
            this.onLoad();
            return d;
          })
          .catch(() => {
            this.admin1Ready.set(country, null);
            return null;
          }),
      );
    }
    return null;
  }

  async provincesAsync(country: string): Promise<Detail | null> {
    this.provinces(country);
    return (await this.admin1.get(country)) ?? null;
  }
}
