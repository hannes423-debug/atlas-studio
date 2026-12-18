/**
 * Camera and projection. The globe and the flat map are one projection that can morph between an
 * orthographic globe (globe = 1) and a flat world projection (globe = 0), so switching views animates.
 */
import {
  geoProjectionMutator,
  geoOrthographicRaw,
  geoNaturalEarth1Raw,
  geoEqualEarthRaw,
  geoEquirectangularRaw,
  geoMercatorRaw,
  geoDistance,
  type GeoProjection,
  type GeoRawProjection,
} from 'd3-geo';
// @ts-expect-error: d3-geo-projection ships no types
import { geoRobinsonRaw, geoWinkel3Raw } from 'd3-geo-projection';
import type { Camera, FlatProjection, LonLat } from './types';

const RAW: Record<FlatProjection, GeoRawProjection> = {
  naturalEarth: geoNaturalEarth1Raw,
  equalEarth: geoEqualEarthRaw,
  equirectangular: geoEquirectangularRaw,
  mercator: geoMercatorRaw,
  robinson: geoRobinsonRaw,
  winkel3: geoWinkel3Raw,
};

/** Half width / half height of each flat projection's world, in raw units, for fitting. */
const EXTENT: Record<FlatProjection, [number, number]> = {
  naturalEarth: [2.74, 1.43],
  equalEarth: [2.71, 1.32],
  equirectangular: [Math.PI, Math.PI / 2],
  mercator: [Math.PI, 2.2],
  robinson: [2.67, 1.36],
  winkel3: [2.57, 1.58],
};

export const PROJECTIONS: Record<FlatProjection, string> = {
  naturalEarth: 'Natural Earth',
  equalEarth: 'Equal Earth',
  robinson: 'Robinson',
  winkel3: 'Winkel Tripel',
  equirectangular: 'Equirectangular',
  mercator: 'Mercator',
};

/**
 * Orthographic inside the visible hemisphere, continuing outward beyond it instead of folding back.
 * Used only while morphing, so the far side unrolls smoothly into the flat map.
 */
const unrolledOrthographicRaw: GeoRawProjection = (l, p) => {
  const cosc = Math.cos(p) * Math.cos(l);
  const c = Math.acos(Math.max(-1, Math.min(1, cosc)));
  const sinc = Math.sin(c);
  if (sinc < 1e-9) return [0, 0];
  const r = c <= Math.PI / 2 ? sinc : 1 + (c - Math.PI / 2);
  return [(r * Math.cos(p) * Math.sin(l)) / sinc, (r * Math.sin(p)) / sinc];
};

function interpolateRaw(a: GeoRawProjection, b: GeoRawProjection, t: number): GeoRawProjection {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return (l, p) => {
    const pa = a(l, p);
    const pb = b(l, p);
    return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t];
  };
}

export interface ViewState extends Camera {
  /** 0 = flat, 1 = globe; fractional while morphing. */
  globe: number;
  flat: FlatProjection;
}

export class Projector {
  readonly projection: GeoProjection;
  private mutate: (raw: GeoRawProjection) => GeoProjection;
  private flatRaw: FlatProjection = 'naturalEarth';
  private t = -1;
  width = 800;
  height = 600;
  /** Space covered by interface panels; the map centers in what is left. */
  inset = { top: 0, right: 0, bottom: 0, left: 0 };

  get safeWidth(): number {
    return Math.max(100, this.width - this.inset.left - this.inset.right);
  }
  get safeHeight(): number {
    return Math.max(100, this.height - this.inset.top - this.inset.bottom);
  }

  constructor() {
    this.mutate = geoProjectionMutator((raw: GeoRawProjection) => raw) as any;
    this.projection = this.mutate(geoOrthographicRaw).precision(0.3);
  }

  /** Base scale at zoom 1 for the current size. */
  baseScale(globe: number, flat: FlatProjection): number {
    const [ex, ey] = EXTENT[flat];
    const w = this.safeWidth;
    const h = this.safeHeight;
    const sFlat = Math.min(w / (2 * ex), h / (2 * ey)) * 0.96;
    const sGlobe = Math.min(w, h) * 0.44;
    return sFlat + (sGlobe - sFlat) * globe;
  }

  update(v: ViewState): GeoProjection {
    if (v.globe !== this.t || v.flat !== this.flatRaw) {
      this.t = v.globe;
      this.flatRaw = v.flat;
      this.mutate(v.globe >= 1 ? geoOrthographicRaw : interpolateRaw(RAW[v.flat], unrolledOrthographicRaw, v.globe));
    }
    const p = this.projection;
    const g = v.globe;
    const lat = clampLat(v.lat, v.flat);
    p.rotate([-v.lon, -lat * g, 0]);
    p.center([0, lat * (1 - g)]);
    p.scale(this.baseScale(g, v.flat) * v.zoom);
    p.translate([this.inset.left + this.safeWidth / 2, this.inset.top + this.safeHeight / 2]);
    if (g >= 1) p.clipAngle(90);
    else if (g > 0) p.clipAngle(90 + 89.9 * (1 - g));
    else p.clipAngle(null as any);
    p.clipExtent(g >= 1 ? null : [[-2, -2], [this.width + 2, this.height + 2]]);
    return p;
  }

  /** Map point under a screen position, or null when off the earth (or while morphing). */
  invert(x: number, y: number, v: ViewState): LonLat | null {
    if (v.globe > 0 && v.globe < 1) return null;
    const ll = this.projection.invert?.([x, y]) as LonLat | null;
    if (!ll || !Number.isFinite(ll[0])) return null;
    if (v.globe >= 1 && geoDistance(ll, [v.lon, v.lat]) > Math.PI / 2 - 1e-6) return null;
    if (v.globe <= 0) {
      // Reject points outside the world outline of the flat map.
      const back = this.projection(ll);
      if (!back || Math.hypot(back[0] - x, back[1] - y) > 1) return null;
    }
    return ll;
  }

  /** Approximate angular radius (radians) of what is visible, for culling. */
  viewRadius(v: ViewState): number {
    const s = this.baseScale(v.globe, v.flat) * v.zoom;
    const r = Math.hypot(this.width, this.height) / 2 / s;
    return v.globe >= 1 ? Math.min(Math.PI / 2, Math.asin(Math.min(1, r))) + 0.02 : Math.min(Math.PI, r * 1.6);
  }
}

export function clampLat(lat: number, flat: FlatProjection): number {
  const m = flat === 'mercator' ? 80 : 89.9;
  return Math.max(-m, Math.min(m, lat));
}

export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Shortest-way longitude interpolation. */
export function lerpLon(a: number, b: number, t: number): number {
  let d = wrapLon(b - a);
  return wrapLon(a + d * t);
}

/**
 * A camera move that zooms out and back in on long flights (van Wijk & Nuij style, simplified):
 * the further apart two places are, the more the camera pulls back mid-flight.
 */
export function flightPath(from: Camera, to: Camera): (t: number) => Camera {
  const dist = geoDistance([from.lon, from.lat], [to.lon, to.lat]); // radians
  const minZoom = Math.min(from.zoom, to.zoom);
  // Zoom that would show both points comfortably.
  const fitZoom = Math.max(0.9, Math.min(minZoom, 1.6 / Math.max(dist, 0.05)));
  const pullback = fitZoom < minZoom * 0.85 ? fitZoom : null;
  const lz0 = Math.log(from.zoom);
  const lz1 = Math.log(to.zoom);
  return (t: number) => {
    const lon = lerpLon(from.lon, to.lon, t);
    const lat = from.lat + (to.lat - from.lat) * t;
    let lz = lz0 + (lz1 - lz0) * t;
    if (pullback) {
      const lp = Math.log(pullback);
      // Quadratic dip through the pull-back zoom at the middle of the flight.
      const base = lz0 + (lz1 - lz0) * t;
      const mid = (lz0 + lz1) / 2;
      lz = base + (lp - mid) * 4 * t * (1 - t);
    }
    return { lon, lat, zoom: Math.exp(lz) };
  };
}
