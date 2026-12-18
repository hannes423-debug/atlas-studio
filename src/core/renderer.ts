/**
 * Draws one frame of the map onto a 2D canvas. Everything the viewer sees in a recording, including
 * captions and the year, is drawn here so PNG and video exports match the screen exactly.
 */
import { geoPath, geoGraticule10, geoDistance, geoInterpolate, type GeoPath, type GeoPermissibleObjects } from 'd3-geo';
import type { Feature, LineString } from 'geojson';
import type { Detail, MapData, Place, Region } from './data';
import type { Projector, ViewState } from './camera';
import type { LayerSettings, LonLat, Marker, ThemeTokens } from './types';
import type { ResolvedRoute, ResolvedTerritory } from './resolve';
import { colorFor, withAlpha } from './theme';
import { formatYear } from './time';

export interface Caption {
  title?: string;
  text?: string;
  /** 0–1 fade. */
  alpha: number;
}

export interface Frame {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  dpr: number;
  view: ViewState;
  projector: Projector;
  theme: ThemeTokens;
  year: number;
  layers: LayerSettings;
  data: MapData;
  fast: boolean;
  countries: Detail;
  historical: Detail | null;
  provinces: Detail | null;
  provincesOf: string | null;
  territories: ResolvedTerritory[];
  markers: Marker[];
  routes: ResolvedRoute[];
  selection: Region | null;
  selectionAge: number;
  selectedItem: string | null;
  highlights: Region[];
  hover: Region | null;
  hoverItem: string | null;
  dim: boolean;
  time: number;
  caption: Caption | null;
  draft: { kind: 'route' | 'territory'; points: LonLat[]; cursor: LonLat | null } | null;
}

const graticule = geoGraticule10();
const SPHERE: GeoPermissibleObjects = { type: 'Sphere' };

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class Renderer {
  private boxes: Box[] = [];
  /** Screen positions of markers and routes from the last frame, for picking. */
  hitMarkers: { id: string; x: number; y: number; r: number }[] = [];
  hitRoutes: { id: string; pts: [number, number][] }[] = [];

  draw(f: Frame): void {
    const { ctx, w, h, dpr, theme: t, view } = f;
    const p = f.projector.update(view);
    const path = geoPath(p, ctx);
    this.boxes = [];
    this.hitMarkers = [];
    this.hitRoutes = [];

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = t.background;
    ctx.fillRect(0, 0, w, h);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const center: LonLat = [view.lon, view.lat];
    const vr = f.projector.viewRadius(view);
    const visible = (r: Region) => view.globe < 1 && view.zoom < 1.3 ? true : geoDistance(center, r.center) - r.radius < vr;

    // ---- Ocean / sphere ------------------------------------------------------------------------
    if (t.shadow && view.globe > 0.3) {
      const s = p.scale();
      const [cx, cy] = p.translate();
      const g = ctx.createRadialGradient(cx, cy + s * 0.08, s * 0.9, cx, cy + s * 0.08, s * 1.18);
      g.addColorStop(0, withAlpha(t.dark ? '#000000' : '#5a6b85', 0.16 * view.globe));
      g.addColorStop(1, withAlpha(t.dark ? '#000000' : '#5a6b85', 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy + s * 0.08, s * 1.18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    path(SPHERE);
    ctx.fillStyle = t.ocean;
    ctx.fill();
    if (view.globe > 0.3) {
      // Soft light from the upper left gives the globe depth without looking glossy.
      const s = p.scale();
      const [cx, cy] = p.translate();
      const g = ctx.createRadialGradient(cx - s * 0.35, cy - s * 0.4, s * 0.1, cx, cy, s * 1.05);
      g.addColorStop(0, withAlpha('#ffffff', t.dark ? 0.04 : 0.35));
      g.addColorStop(1, withAlpha(t.dark ? '#000000' : '#8090a8', t.dark ? 0.25 : 0.12));
      ctx.fillStyle = g;
      ctx.globalAlpha = view.globe;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (f.layers.graticule) {
      ctx.beginPath();
      path(graticule);
      ctx.strokeStyle = t.graticule;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    // ---- Land -------------------------------------------------------------------------------------
    const countries = f.countries.regions.filter(visible);
    ctx.beginPath();
    for (const r of countries) path(r.feature);
    ctx.fillStyle = t.land;
    ctx.fill();

    const historical = f.layers.borders === 'historical' || (f.layers.borders === 'auto' && f.year < 2000);
    const showPolities = historical && f.historical;

    if (showPolities) {
      // Group by color so each color is one fill call.
      const byColor = new Map<string, Region[]>();
      for (const r of f.historical!.regions) {
        if (!visible(r)) continue;
        const c = colorFor(r.name, t.palette);
        if (!byColor.has(c)) byColor.set(c, []);
        byColor.get(c)!.push(r);
      }
      ctx.globalAlpha = t.polityTint;
      for (const [c, rs] of byColor) {
        ctx.beginPath();
        for (const r of rs) path(r.feature);
        ctx.fillStyle = c;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (f.hover && f.hover !== f.selection && f.hover.kind !== 'territory') {
      ctx.beginPath();
      path(f.hover.feature);
      ctx.fillStyle = showPolities && f.hover.kind === 'polity' ? withAlpha(t.text, 0.06) : t.landHover;
      ctx.fill();
    }

    // ---- Water ---------------------------------------------------------------------------------------
    if (f.layers.rivers && f.data.water) {
      ctx.beginPath();
      path(f.data.water.lakes);
      ctx.fillStyle = t.water;
      ctx.fill();
      if (view.zoom > 1.6 && !f.fast) {
        ctx.beginPath();
        for (const r of f.data.water.rivers.features) {
          const rank = (r.properties as any)?.scalerank ?? 6;
          if (rank <= 2 + Math.log2(view.zoom) * 1.6) path(r);
        }
        ctx.strokeStyle = t.river;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    // ---- Provinces of the focused country -----------------------------------------------------------
    if (f.layers.provinces && f.provinces && view.zoom > 1.8) {
      ctx.beginPath();
      path(f.provinces.borders);
      ctx.strokeStyle = t.province;
      ctx.lineWidth = 0.6;
      ctx.stroke();
      if (f.hover?.kind === 'province' && f.hover !== f.selection) {
        ctx.beginPath();
        path(f.hover.feature);
        ctx.fillStyle = withAlpha(t.accent, 0.06);
        ctx.fill();
      }
    }

    // ---- Borders ------------------------------------------------------------------------------------------
    if (f.layers.borders !== 'none') {
      ctx.beginPath();
      if (showPolities) path(f.historical!.borders);
      else path(f.countries.borders);
      ctx.strokeStyle = t.border;
      ctx.lineWidth = t.borderWidth;
      ctx.stroke();
      if (showPolities) {
        // Outer edges of polities that do not touch the coast.
        ctx.beginPath();
        path(f.historical!.coast);
        ctx.strokeStyle = withAlpha(t.border, 0.6);
        ctx.lineWidth = t.borderWidth * 0.8;
        ctx.stroke();
      }
    }
    ctx.beginPath();
    path(f.countries.coast);
    ctx.strokeStyle = t.coast;
    ctx.lineWidth = t.coastWidth;
    ctx.stroke();

    // ---- Project territories ------------------------------------------------------------------------
    for (const rt of f.territories) {
      if (!visible(rt.region)) continue;
      const sel = f.selectedItem === rt.territory.id || f.selection?.key === rt.region.key;
      ctx.beginPath();
      path(rt.region.feature);
      ctx.fillStyle = withAlpha(rt.color, rt.territory.opacity ?? 0.42);
      ctx.fill();
      ctx.strokeStyle = withAlpha(rt.color, sel ? 1 : 0.9);
      ctx.lineWidth = sel ? 2 : 1.3;
      ctx.stroke();
    }

    // ---- Selection: dim the rest, then outline -----------------------------------------------------------
    const focus = f.selection ? [f.selection, ...f.highlights] : f.highlights;
    if (focus.length && f.dim) {
      ctx.beginPath();
      path(SPHERE);
      for (const r of focus) path(r.feature);
      ctx.fillStyle = t.veil;
      ctx.fill('evenodd');
    }
    if (focus.length) {
      const age = Math.min(1, f.selectionAge / 600);
      const ease = 1 - Math.pow(1 - age, 3);
      ctx.save();
      ctx.beginPath();
      for (const r of focus) path(r.feature);
      if (t.glow > 0) {
        ctx.shadowColor = withAlpha(t.highlight, 0.55 * ease);
        ctx.shadowBlur = t.glow * dpr * ease;
      }
      ctx.strokeStyle = t.highlight;
      ctx.lineWidth = t.highlightWidth * (0.6 + 0.4 * ease);
      ctx.globalAlpha = 0.35 + 0.65 * ease;
      ctx.stroke();
      ctx.restore();
      if (f.provinces && f.selection?.kind === 'country' && f.layers.provinces) {
        // Province lines on top of the veil so the focused country reads clearly.
        ctx.beginPath();
        path(f.provinces.borders);
        ctx.strokeStyle = withAlpha(t.highlight, 0.22);
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }

    // ---- Routes -----------------------------------------------------------------------------------------
    for (const rr of f.routes) this.drawRoute(f, path, rr);

    // ---- Draft (route / territory being drawn) -------------------------------------------------------------
    if (f.draft && f.draft.points.length) {
      const pts = [...f.draft.points, ...(f.draft.cursor ? [f.draft.cursor] : [])];
      ctx.beginPath();
      if (f.draft.kind === 'territory' && pts.length > 2) {
        path({ type: 'Polygon', coordinates: [[...pts, pts[0]]] } as any);
        ctx.fillStyle = withAlpha(t.accent, 0.12);
        ctx.fill();
      } else path({ type: 'LineString', coordinates: pts });
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);
      for (const pt of f.draft.points) {
        const xy = p(pt);
        if (!xy) continue;
        ctx.beginPath();
        ctx.arc(xy[0], xy[1], 3.5, 0, Math.PI * 2);
        ctx.fillStyle = t.land;
        ctx.fill();
        ctx.strokeStyle = t.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // ---- Labels (collision-aware, most important first) ------------------------------------------------
    for (const m of f.markers) this.drawMarker(f, m);
    if (f.layers.labels) {
      const focusKeys = new Set(focus.map((r) => r.key));
      const dimLabels = focus.length > 0 && f.dim;
      if (f.selection) this.regionLabel(f, f.selection, true);
      for (const r of f.highlights) this.regionLabel(f, r, true);
      if (dimLabels) ctx.globalAlpha = 0.45;
      for (const rt of f.territories) {
        if (rt.territory.hideLabel) continue;
        if (dimLabels && !focusKeys.has(rt.region.key)) ctx.globalAlpha = 0.5;
        this.regionLabel(f, rt.region, true, rt.color);
        ctx.globalAlpha = 1;
      }
      if (dimLabels) ctx.globalAlpha = 0.45;
      if (showPolities) {
        const rs = f.historical!.regions.filter(visible).sort((a, b) => b.area - a.area);
        for (const r of rs) this.regionLabel(f, r, false);
      } else {
        const rs = countries.slice().sort((a, b) => b.area - a.area);
        for (const r of rs) this.regionLabel(f, r, false);
      }
      if (f.provinces && view.zoom > 3) {
        const rs = f.provinces.regions.filter(visible).sort((a, b) => b.area - a.area);
        ctx.globalAlpha = 1;
        for (const r of rs) this.regionLabel(f, r, false, undefined, true);
      }
      ctx.globalAlpha = 1;
    }
    if (f.layers.cities && f.data.places.length && !showPolities) this.drawPlaces(f, f.data.places);

    // ---- Year and captions (part of the picture, so they appear in exports) ----------------------------
    if (f.layers.yearBadge) this.drawYear(f);
    if (f.layers.captions && f.caption && f.caption.alpha > 0.01) this.drawCaption(f, f.caption);
  }

  private project(f: Frame, pt: LonLat): [number, number] | null {
    if (f.view.globe >= 0.5 && geoDistance(pt, [f.view.lon, f.view.lat]) > Math.PI / 2 - 0.02) return null;
    const xy = f.projector.projection(pt);
    if (!xy || !Number.isFinite(xy[0])) return null;
    if (xy[0] < -50 || xy[1] < -50 || xy[0] > f.w + 50 || xy[1] > f.h + 50) return null;
    return xy as [number, number];
  }

  private fits(b: Box): boolean {
    for (const o of this.boxes) if (b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) return false;
    this.boxes.push(b);
    return true;
  }

  private text(f: Frame, s: string, x: number, y: number, opts: { size: number; weight?: number; color?: string; align?: CanvasTextAlign; spacing?: number; font?: string; halo?: boolean }): Box {
    const { ctx, theme: t } = f;
    ctx.font = `${opts.weight ?? 500} ${opts.size}px ${opts.font ?? t.font}`;
    (ctx as any).letterSpacing = `${opts.spacing ?? 0}px`;
    ctx.textAlign = opts.align ?? 'center';
    ctx.textBaseline = 'middle';
    const wdt = ctx.measureText(s).width;
    if (opts.halo !== false) {
      ctx.strokeStyle = t.halo;
      ctx.lineWidth = 3;
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = opts.color ?? t.text;
    ctx.fillText(s, x, y);
    (ctx as any).letterSpacing = '0px';
    const x0 = opts.align === 'left' ? x : opts.align === 'right' ? x - wdt : x - wdt / 2;
    return { x0, y0: y - opts.size / 2, x1: x0 + wdt, y1: y + opts.size / 2 };
  }

  private measure(f: Frame, s: string, size: number, weight: number, spacing: number): number {
    f.ctx.font = `${weight} ${size}px ${f.theme.font}`;
    (f.ctx as any).letterSpacing = `${spacing}px`;
    const w = f.ctx.measureText(s).width;
    (f.ctx as any).letterSpacing = '0px';
    return w;
  }

  private regionLabel(f: Frame, r: Region, force: boolean, color?: string, small = false): void {
    const xy = this.project(f, r.labelAt);
    if (!xy) return;
    const scale = f.projector.projection.scale();
    const side = Math.sqrt(r.area) * scale; // rough size of the region on screen, px
    const upper = f.theme.labelCase === 'upper' && !small;
    const name = upper ? r.name.toUpperCase() : r.name;
    let size = small ? Math.max(9, Math.min(12, 8 + side / 60)) : Math.max(9.5, Math.min(17, 8.5 + side / 45));
    if (force) size = Math.max(size, 12);
    const weight = small ? 450 : upper ? 600 : 550;
    const spacing = upper ? size * 0.12 : 0;
    const tw = this.measure(f, name, size, weight, spacing);
    if (!force && side < tw * 0.75) return;
    const box = { x0: xy[0] - tw / 2 - 3, y0: xy[1] - size / 2 - 2, x1: xy[0] + tw / 2 + 3, y1: xy[1] + size / 2 + 2 };
    if (!this.fits(box) && !force) return;
    this.text(f, name, xy[0], xy[1], {
      size,
      weight,
      spacing,
      color: color ? darken(color, f.theme.dark) : small ? f.theme.textMuted : withAlpha(f.theme.text, r.kind === 'polity' ? 0.78 : 0.62),
    });
  }

  private drawPlaces(f: Frame, places: Place[]): void {
    const { ctx, theme: t, view } = f;
    const maxRank = view.zoom < 1.5 ? 1 : Math.min(10, 1 + Math.log2(view.zoom) * 1.8);
    if (f.selection && f.dim) ctx.globalAlpha = 0.55;
    let shown = 0;
    for (const pl of places) {
      if (pl.rank > maxRank && !(pl.capital === 2 && view.zoom > 1.8)) continue;
      const xy = this.project(f, [pl.lon, pl.lat]);
      if (!xy) continue;
      const size = pl.capital === 2 ? 11 : 10;
      const tw = this.measure(f, pl.name, size, 500, 0);
      const box = { x0: xy[0] - 4, y0: xy[1] - size / 2 - 1, x1: xy[0] + tw + 10, y1: xy[1] + size / 2 + 1 };
      if (!this.fits(box)) continue;
      ctx.beginPath();
      if (pl.capital === 2) {
        ctx.arc(xy[0], xy[1], 3.2, 0, Math.PI * 2);
        ctx.fillStyle = t.land;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = t.text;
        ctx.stroke();
      } else {
        ctx.arc(xy[0], xy[1], 2.1, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(t.text, 0.7);
        ctx.fill();
      }
      this.text(f, pl.name, xy[0] + 7, xy[1], { size, weight: pl.capital === 2 ? 550 : 450, align: 'left', color: withAlpha(t.text, 0.8) });
      if (++shown > 160) break;
    }
    ctx.globalAlpha = 1;
  }

  private drawMarker(f: Frame, m: Marker): void {
    const xy = this.project(f, [m.lon, m.lat]);
    if (!xy) return;
    const { ctx, theme: t } = f;
    const color = m.color ?? t.marker;
    const r = (m.size ?? 5) as number;
    const [x, y] = xy;
    const selected = f.selectedItem === m.id;
    const hovered = f.hoverItem === m.id;
    if (m.pulse) {
      const k = (f.time % 1800) / 1800;
      ctx.beginPath();
      ctx.arc(x, y, r + k * 16, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(color, 0.5 * (1 - k));
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (selected || hovered) {
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(color, 0.18);
      ctx.fill();
    }
    ctx.beginPath();
    switch (m.shape ?? 'dot') {
      case 'square':
        ctx.rect(x - r, y - r, r * 2, r * 2);
        break;
      case 'diamond':
        ctx.moveTo(x, y - r * 1.3);
        ctx.lineTo(x + r * 1.3, y);
        ctx.lineTo(x, y + r * 1.3);
        ctx.lineTo(x - r * 1.3, y);
        ctx.closePath();
        break;
      case 'star':
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 ? r * 0.6 : r * 1.5;
          ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        }
        ctx.closePath();
        break;
      case 'pin':
        ctx.arc(x, y - r * 2.2, r * 1.1, Math.PI * 0.8, Math.PI * 2.2);
        ctx.lineTo(x, y);
        ctx.closePath();
        break;
      default:
        ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    if (m.shape === 'ring') {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = color;
      ctx.fillStyle = t.land;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = t.halo;
      ctx.stroke();
    }
    this.hitMarkers.push({ id: m.id, x, y: m.shape === 'pin' ? y - r * 2 : y, r: r + 6 });
    this.boxes.push({ x0: x - r - 2, y0: y - r - 2, x1: x + r + 2, y1: y + r + 2 });
    if (!m.hideLabel && m.name && f.layers.labels) {
      const size = selected ? 13 : 12;
      const tw = this.measure(f, m.name, size, 600, 0);
      const box = { x0: x + r + 4, y0: y - size / 2 - 1, x1: x + r + 8 + tw, y1: y + size / 2 + 1 };
      if (this.fits(box) || selected) this.text(f, m.name, x + r + 6, y, { size, weight: 600, align: 'left' });
    }
  }

  private drawRoute(f: Frame, path: GeoPath<any, any>, rr: ResolvedRoute): void {
    const { ctx, theme: t } = f;
    const r = rr.route;
    if (rr.progress <= 0) return;
    const color = r.color ?? t.route;
    const width = r.width ?? 2;
    const selected = f.selectedItem === r.id || f.hoverItem === r.id;

    // Dense geodesic samples so partial drawing and arrowheads follow the curve.
    const samples: LonLat[] = [];
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      if (r.path === 'straight') {
        for (let k = 0; k < 24; k++) samples.push([a[0] + ((b[0] - a[0]) * k) / 24, a[1] + ((b[1] - a[1]) * k) / 24]);
      } else {
        const interp = geoInterpolate(a, b);
        const n = Math.max(8, Math.ceil(geoDistance(a, b) * 60));
        for (let k = 0; k < n; k++) samples.push(interp(k / n) as LonLat);
      }
    }
    samples.push(r.points[r.points.length - 1]);
    const lens = [0];
    for (let i = 1; i < samples.length; i++) lens.push(lens[i - 1] + geoDistance(samples[i - 1], samples[i]));
    const total = lens[lens.length - 1] || 1;
    const target = total * rr.progress;
    const drawn: LonLat[] = [samples[0]];
    for (let i = 1; i < samples.length; i++) {
      if (lens[i] <= target) drawn.push(samples[i]);
      else {
        const k = (target - lens[i - 1]) / (lens[i] - lens[i - 1] || 1);
        drawn.push(geoInterpolate(samples[i - 1], samples[i])(k) as LonLat);
        break;
      }
    }
    const line: Feature<LineString> = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: drawn } };
    ctx.save();
    if (selected) {
      ctx.beginPath();
      path(line);
      ctx.strokeStyle = withAlpha(color, 0.2);
      ctx.lineWidth = width + 8;
      ctx.stroke();
    }
    ctx.beginPath();
    path(line);
    ctx.setLineDash(r.style === 'dashed' ? [width * 4, width * 3] : r.style === 'dotted' ? [0.1, width * 2.5] : []);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();

    const pts: [number, number][] = [];
    for (const s of drawn) {
      const xy = this.project(f, s);
      if (xy) pts.push(xy);
    }
    this.hitRoutes.push({ id: r.id, pts });

    // Arrowhead (or a moving head dot while growing).
    const end = drawn[drawn.length - 1];
    const before = drawn[Math.max(0, drawn.length - 3)];
    const e = this.project(f, end);
    const b = this.project(f, before);
    if (e && b && (e[0] !== b[0] || e[1] !== b[1])) {
      const ang = Math.atan2(e[1] - b[1], e[0] - b[0]);
      if (r.arrow !== false) {
        const s = 5 + width * 1.8;
        ctx.beginPath();
        ctx.moveTo(e[0] + Math.cos(ang) * s * 0.35, e[1] + Math.sin(ang) * s * 0.35);
        ctx.lineTo(e[0] - Math.cos(ang - 0.45) * s, e[1] - Math.sin(ang - 0.45) * s);
        ctx.lineTo(e[0] - Math.cos(ang + 0.45) * s, e[1] - Math.sin(ang + 0.45) * s);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      } else if (rr.progress < 1) {
        ctx.beginPath();
        ctx.arc(e[0], e[1], width + 2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    if (r.name && f.layers.labels && pts.length > 2 && rr.progress > 0.5) {
      const mid = pts[Math.floor(pts.length / 2)];
      const size = 11;
      const tw = this.measure(f, r.name, size, 500, 0);
      const box = { x0: mid[0] - tw / 2, y0: mid[1] - 18, x1: mid[0] + tw / 2, y1: mid[1] - 4 };
      if (this.fits(box)) this.text(f, r.name, mid[0], mid[1] - 11, { size, weight: 550, color: darken(color, t.dark), font: t.font });
    }
  }

  private drawYear(f: Frame): void {
    const { ctx, theme: t } = f;
    const s = formatYear(f.year);
    const size = Math.max(22, Math.min(44, f.w / 26));
    ctx.font = `300 ${size}px ${t.headingFont}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const ins = f.projector.inset;
    const x = ins.left + Math.max(20, f.w * 0.025);
    const y = f.h - ins.bottom - Math.max(20, f.h * 0.035);
    (ctx as any).letterSpacing = `${-size * 0.02}px`;
    ctx.fillStyle = withAlpha(t.text, 0.82);
    ctx.fillText(s, x, y);
    (ctx as any).letterSpacing = '0px';
  }

  private drawCaption(f: Frame, c: Caption): void {
    const { ctx, theme: t } = f;
    const maxW = Math.min((f.w - f.projector.inset.left - f.projector.inset.right) * 0.8, 640);
    const titleSize = Math.max(17, Math.min(26, f.w / 52));
    const textSize = Math.max(13, Math.min(17, f.w / 80));
    const lines = c.text ? wrap(ctx, c.text, maxW - 48, `400 ${textSize}px ${t.font}`) : [];
    ctx.font = `600 ${titleSize}px ${t.headingFont}`;
    const titleW = c.title ? ctx.measureText(c.title).width : 0;
    const contentW = Math.max(titleW, ...lines.map((l) => { ctx.font = `400 ${textSize}px ${t.font}`; return ctx.measureText(l).width; }));
    const boxW = Math.min(maxW, contentW + 48);
    const boxH = 32 + (c.title ? titleSize * 1.2 : 0) + (c.title && lines.length ? 6 : 0) + lines.length * textSize * 1.45;
    const ins = f.projector.inset;
    const x = ins.left + (f.w - ins.left - ins.right - boxW) / 2;
    const y = f.h - ins.bottom - boxH - Math.max(28, f.h * 0.06);
    ctx.save();
    ctx.globalAlpha = c.alpha;
    ctx.shadowColor = 'rgba(20,30,50,0.14)';
    ctx.shadowBlur = 24 * f.dpr;
    ctx.shadowOffsetY = 6 * f.dpr;
    ctx.beginPath();
    roundRect(ctx, x, y, boxW, boxH, 14);
    ctx.fillStyle = t.dark ? withAlpha('#151c27', 0.94) : withAlpha('#ffffff', 0.95);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let cy = y + 16;
    if (c.title) {
      ctx.font = `600 ${titleSize}px ${t.headingFont}`;
      ctx.fillStyle = t.text;
      ctx.fillText(c.title, x + 24, cy);
      cy += titleSize * 1.2 + (lines.length ? 6 : 0);
    }
    ctx.font = `400 ${textSize}px ${t.font}`;
    ctx.fillStyle = t.textMuted;
    for (const l of lines) {
      ctx.fillText(l, x + 24, cy);
      cy += textSize * 1.45;
    }
    ctx.restore();
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, font: string): string[] {
  ctx.font = font;
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        out.push(line);
        line = word;
      } else line = test;
    }
    if (line) out.push(line);
  }
  return out.slice(0, 6);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Text in a territory's color needs to be darker than its fill to stay readable. */
function darken(color: string, dark: boolean): string {
  if (!color.startsWith('#')) return color;
  const n = parseInt(color.slice(1, 7), 16);
  const k = dark ? 1.35 : 0.55;
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
