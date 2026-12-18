/**
 * The studio: owns the project, the live view state and the canvas, runs the frame loop, handles
 * map interaction, and exposes the operations used by both the interface and the scripting API.
 */
import { geoContains, geoPath } from 'd3-geo';
import { easeCubicInOut } from 'd3-ease';
import type { Feature, Geometry } from 'geojson';
import { MapData, makeRegion, type Region } from '../core/data';
import { Projector, flightPath, wrapLon, clampLat, type ViewState } from '../core/camera';
import { Renderer, type Caption } from '../core/renderer';
import { clearShapeCache, findPolities, resolveRoutes, resolveTerritories, visibleMarkers } from '../core/resolve';
import { applyThemeToDocument, resolveTheme } from '../core/theme';
import { normalizeProject, saveStored, uid } from '../core/project';
import type { Camera, LonLat, Marker, Project, Route, Scene, Territory, ThemeTokens, TimelineEvent, ViewMode } from '../core/types';

export type Tool = 'select' | 'marker' | 'route' | 'territory';
export type ItemType = 'marker' | 'route' | 'territory' | 'event' | 'scene';
export interface ItemRef {
  type: ItemType;
  id: string;
}
export type Aspect = 'fill' | '16:9' | '9:16' | '1:1' | '4:3';

type Listener = (detail?: any) => void;

interface Anim {
  start: number;
  duration: number;
  step: (t: number) => void;
  done: () => void;
  ease: (t: number) => number;
}

export class Studio {
  readonly data = new MapData();
  readonly projector = new Projector();
  readonly renderer = new Renderer();
  readonly canvas: HTMLCanvasElement;
  readonly stage: HTMLElement;
  private ctx: CanvasRenderingContext2D;

  project: Project;
  projectId: string = uid('p');
  theme: ThemeTokens;
  year: number;
  view: ViewState;
  selection: Region | null = null;
  private selectionAt = 0;
  item: ItemRef | null = null;
  focusCountry: string | null = null;
  hover: Region | null = null;
  hoverItem: string | null = null;
  highlights: string[] = [];
  tool: Tool = 'select';
  draft: { kind: 'route' | 'territory'; points: LonLat[]; cursor: LonLat | null } | null = null;
  playing = false;
  presenting = false;
  sceneIndex = -1;
  aspect: Aspect = 'fill';
  /** Pixel ratio override while recording a video at a fixed size. */
  recordScale: number | null = null;
  /** Supplied by the interface: how much of the canvas each panel covers. */
  getInsets: () => { top: number; right: number; bottom: number; left: number } = () => ({ top: 0, right: 0, bottom: 0, left: 0 });

  private caption: (Caption & { until?: number; sticky?: boolean }) | null = null;
  private anims = new Set<Anim>();
  private listeners = new Map<string, Set<Listener>>();
  private dirty = true;
  private interacting = 0;
  private lastFrame = 0;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private saveTimer = 0;
  private cssW = 800;
  private cssH = 600;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas';
    stage.dataset.aspect = 'fill';
    stage.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.project = normalizeProject({}).project;
    this.theme = resolveTheme('soft');
    this.year = this.project.timeline.year;
    this.view = { ...this.project.view.camera, globe: 1, flat: 'naturalEarth' };
    this.data.onLoad = () => {
      clearShapeCache();
      this.invalidate();
      this.emit('data');
    };
    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize();
    this.bindInput();
    requestAnimationFrame((t) => this.loop(t));
  }

  async init(): Promise<void> {
    await this.data.init();
    this.data.prefetchAround(this.year);
    this.invalidate();
  }

  // ---- Events ------------------------------------------------------------------------------------------

  on(name: string, fn: Listener): () => void {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(fn);
    return () => this.listeners.get(name)!.delete(fn);
  }

  emit(name: string, detail?: any): void {
    this.listeners.get(name)?.forEach((fn) => fn(detail));
  }

  invalidate(): void {
    this.dirty = true;
  }

  // ---- Project -----------------------------------------------------------------------------------------

  /** Replaces the project. Accepts loose input; returns warnings about anything that was fixed. */
  load(input: any, opts: { id?: string; keepView?: boolean } = {}): string[] {
    const { project, warnings } = normalizeProject(input);
    this.project = project;
    this.projectId = opts.id ?? uid('p');
    this.undoStack = [];
    this.redoStack = [];
    clearShapeCache();
    this.selection = null;
    this.item = null;
    this.focusCountry = null;
    this.highlights = [];
    this.caption = null;
    this.sceneIndex = -1;
    this.applyTheme();
    this.year = project.timeline.year;
    this.data.prefetchAround(this.year);
    if (!opts.keepView) {
      this.view = { ...project.view.camera, globe: project.view.mode === 'globe' ? 1 : 0, flat: project.view.projection ?? 'naturalEarth' };
    }
    this.emit('project');
    this.emit('year');
    this.emit('select');
    this.emit('view');
    this.invalidate();
    return warnings;
  }

  /** Makes a change to the project with undo support. */
  update(fn: (p: Project) => void, opts: { source?: string; silent?: boolean } = {}): void {
    this.undoStack.push(JSON.stringify(this.project));
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    fn(this.project);
    clearShapeCache();
    this.afterChange(opts.source);
  }

  private afterChange(source?: string): void {
    this.applyTheme();
    this.invalidate();
    this.emit('project', { source });
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 600);
  }

  save(): void {
    this.project.timeline.year = Math.round(this.year);
    this.project.view.camera = { lon: round(this.view.lon, 3), lat: round(this.view.lat, 3), zoom: round(this.view.zoom, 3) };
    this.project.view.mode = this.view.globe >= 0.5 ? 'globe' : 'flat';
    this.project.view.projection = this.view.flat;
    try {
      saveStored(this.projectId, this.project);
    } catch {
      /* storage full or unavailable */
    }
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(prev);
    clearShapeCache();
    this.validateItem();
    this.afterChange();
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(next);
    clearShapeCache();
    this.validateItem();
    this.afterChange();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private validateItem(): void {
    if (this.item && !this.findItem(this.item)) this.selectItem(null);
  }

  applyTheme(): void {
    this.theme = resolveTheme(this.project.theme.preset, this.project.theme.overrides);
    applyThemeToDocument(this.theme);
    this.invalidate();
  }

  findItem(ref: ItemRef): Marker | Route | Territory | TimelineEvent | Scene | undefined {
    const list = this.listFor(ref.type) as { id: string }[];
    return list.find((x) => x.id === ref.id) as any;
  }

  listFor(type: ItemType): (Marker | Route | Territory | TimelineEvent | Scene)[] {
    const p = this.project;
    return type === 'marker' ? p.markers : type === 'route' ? p.routes : type === 'territory' ? p.territories : type === 'event' ? p.events : p.scenes;
  }

  addItem<T extends { id: string }>(type: ItemType, item: T, opts: { select?: boolean } = {}): T {
    if (!item.id) item.id = uid(type);
    const list = this.listFor(type) as unknown as T[];
    if (list.some((x) => x.id === item.id)) item.id = `${item.id}-${uid('x').slice(-4)}`;
    this.update(() => {
      list.push(item);
      if (type === 'event') this.project.events.sort((a, b) => a.year - b.year);
    });
    if (opts.select !== false) this.selectItem({ type, id: item.id });
    return item;
  }

  patchItem(ref: ItemRef, patch: Record<string, any>, source?: string): void {
    const it = this.findItem(ref);
    if (!it) return;
    this.update(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))) delete (it as any)[k];
        else (it as any)[k] = v;
      }
      if (ref.type === 'event') this.project.events.sort((a, b) => a.year - b.year);
    }, { source });
  }

  removeItem(ref: ItemRef): void {
    this.update(() => {
      const list = this.listFor(ref.type) as { id: string }[];
      const i = list.findIndex((x) => x.id === ref.id);
      if (i >= 0) list.splice(i, 1);
    });
    if (this.item?.id === ref.id) this.selectItem(null);
  }

  moveItem(ref: ItemRef, delta: number): void {
    this.update(() => {
      const list = this.listFor(ref.type) as { id: string }[];
      const i = list.findIndex((x) => x.id === ref.id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
    });
  }

  // ---- Time ------------------------------------------------------------------------------------------------

  /** Goes to a year. With `animate`, timeline events passed on the way show their captions unless `events` is false. */
  setYear(y: number, opts: { animate?: number; source?: string; events?: boolean } = {}): Promise<void> {
    const { start, end } = this.project.timeline;
    const target = y;
    if (target < start || target > end) {
      // Years outside the timeline widen it rather than being refused.
      this.project.timeline.start = Math.min(start, target);
      this.project.timeline.end = Math.max(end, target);
      this.emit('project', { source: 'timeline' });
    }
    this.stopAnims('year');
    if (opts.animate) {
      const from = this.year;
      return this.animate(opts.animate, (t) => this.setYearNow(from + (target - from) * t, opts.events !== false), 'year');
    }
    this.setYearNow(target, false);
    return Promise.resolve();
  }

  private setYearNow(y: number, passEvents: boolean): void {
    const prev = this.year;
    this.year = y;
    if (passEvents) this.checkEvents(prev, y);
    if (Math.floor(prev) !== Math.floor(y)) {
      this.data.prefetchAround(y);
      this.emit('year');
    }
    this.invalidate();
  }

  private checkEvents(prev: number, y: number): void {
    const lo = Math.min(prev, y);
    const hi = Math.max(prev, y);
    for (const e of this.project.events) {
      if (e.year > lo && e.year <= hi) {
        this.showCaption({ title: e.title, text: e.description }, 3800);
        this.emit('event', e);
      }
    }
  }

  play(): void {
    if (this.playing) return;
    if (this.year >= this.project.timeline.end) this.setYear(this.project.timeline.start);
    this.playing = true;
    this.emit('play');
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.emit('play');
  }

  togglePlay(): void {
    this.playing ? this.pause() : this.play();
  }

  // ---- Camera --------------------------------------------------------------------------------------------

  setMode(mode: ViewMode, animate = true): Promise<void> {
    const target = mode === 'globe' ? 1 : 0;
    if (this.view.globe === target) return Promise.resolve();
    const from = this.view.globe;
    this.stopAnims('mode');
    if (!animate) {
      this.view.globe = target;
      this.emit('view');
      this.invalidate();
      return Promise.resolve();
    }
    return this.animate(1300, (t) => {
      this.view.globe = from + (target - from) * t;
      if (t === 1) this.emit('view');
    }, 'mode');
  }

  flyTo(target: Partial<Camera>, duration = 1800): Promise<void> {
    const from: Camera = { lon: this.view.lon, lat: this.view.lat, zoom: this.view.zoom };
    const to: Camera = { lon: target.lon ?? from.lon, lat: target.lat ?? from.lat, zoom: target.zoom ?? from.zoom };
    this.stopCameraAnims();
    if (duration <= 0) {
      Object.assign(this.view, to);
      this.emit('view');
      this.invalidate();
      return Promise.resolve();
    }
    const fn = flightPath(from, to);
    return this.animate(duration, (t) => {
      Object.assign(this.view, fn(t));
      if (t === 1) this.emit('view');
    }, 'camera');
  }

  /** Camera that frames a feature. `mode` is the view the camera is for (defaults to the current one). */
  fitCamera(f: Feature<Geometry, any> | Region, padding = 0.12, maxZoom = 60, mode?: ViewMode): Camera {
    const region = 'key' in f ? f : makeRegion('tmp', 'tmp', '', 'territory', f);
    const globe = mode ? (mode === 'globe' ? 1 : 0) : this.view.globe >= 0.5 ? 1 : 0;
    const view: ViewState = { ...this.view, lon: region.center[0], lat: region.center[1], zoom: 1, globe };
    this.projector.update(view);
    const b = geoPath(this.projector.projection).bounds(region.feature as any);
    const bw = Math.max(1, b[1][0] - b[0][0]);
    const bh = Math.max(1, b[1][1] - b[0][1]);
    const sw = this.projector.safeWidth;
    const sh = this.projector.safeHeight;
    let zoom = Math.min((sw * (1 - 2 * padding)) / bw, (sh * (1 - 2 * padding)) / bh);
    let center = region.center;
    if (globe === 0) {
      const mid = this.projector.projection.invert?.([(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2]);
      if (mid && Number.isFinite(mid[0])) center = mid as LonLat;
    }
    zoom = Math.max(0.85, Math.min(maxZoom, zoom));
    this.projector.update(this.view);
    return { lon: center[0], lat: center[1], zoom };
  }

  fitTo(target: Region | Feature<Geometry, any>, opts: { padding?: number; duration?: number } = {}): Promise<void> {
    return this.flyTo(this.fitCamera(target, opts.padding), opts.duration ?? 1600);
  }

  zoomBy(k: number, duration = 350): Promise<void> {
    return this.flyTo({ zoom: Math.max(0.6, Math.min(120, this.view.zoom * k)) }, duration);
  }

  resetView(): Promise<void> {
    return this.flyTo({ lon: this.view.lon, lat: this.view.globe >= 0.5 ? 20 : 15, zoom: 1 }, 1200);
  }

  private stopCameraAnims(): void {
    this.stopAnims('camera');
  }

  /** Ends running animations with a tag; their promises resolve so awaiting code moves on. */
  stopAnims(tag: string): void {
    for (const a of this.anims) {
      if ((a as any).tag === tag) {
        this.anims.delete(a);
        a.done();
      }
    }
  }

  animate(duration: number, step: (t: number) => void, tag?: string): Promise<void> {
    return new Promise((resolve) => {
      const a: Anim & { tag?: string } = { start: performance.now(), duration, step, done: resolve, ease: easeCubicInOut, tag };
      this.anims.add(a);
      this.invalidate();
    });
  }

  // ---- Selection -----------------------------------------------------------------------------------------

  select(region: Region | null, opts: { fly?: boolean } = {}): void {
    this.selection = region;
    this.selectionAt = performance.now();
    if (region?.kind === 'country') {
      this.focusCountry = region.id;
      this.data.provinces(region.id);
    } else if (region?.kind === 'province') {
      this.focusCountry = region.props.country ?? this.focusCountry;
    } else if (!region) {
      this.focusCountry = null;
    }
    if (region && region.kind !== 'territory') this.item = null;
    this.emit('select');
    this.invalidate();
    if (region && (opts.fly ?? this.project.behaviour.zoomOnSelect)) this.fitTo(region, { padding: region.kind === 'province' ? 0.18 : 0.12 });
  }

  selectItem(ref: ItemRef | null, opts: { fly?: boolean } = {}): void {
    this.item = ref;
    if (ref?.type !== 'territory') this.selection = null;
    if (ref?.type === 'territory') {
      const rt = resolveTerritories(this.project, this.data, this.year, this.theme.palette).find((x) => x.territory.id === ref.id);
      this.selection = rt?.region ?? null;
      this.selectionAt = performance.now();
    }
    this.emit('select');
    this.invalidate();
    if (ref && opts.fly) this.flyToItem(ref);
  }

  flyToItem(ref: ItemRef): Promise<void> {
    const it: any = this.findItem(ref);
    if (!it) return Promise.resolve();
    if (ref.type === 'marker') return this.flyTo({ lon: it.lon, lat: it.lat, zoom: Math.max(this.view.zoom, 3) });
    if (ref.type === 'event' && it.lon != null) return this.flyTo({ lon: it.lon, lat: it.lat, zoom: Math.max(this.view.zoom, 2.5) });
    if (ref.type === 'route') {
      const f: Feature<Geometry, any> = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: it.points } };
      return this.fitTo(f, { padding: 0.18 });
    }
    if (ref.type === 'territory' && this.selection) return this.fitTo(this.selection);
    if (ref.type === 'scene') return this.goToScene(this.project.scenes.indexOf(it));
    return Promise.resolve();
  }

  /** Finds a region or item by id or name: country code, territory id, marker id, polity name or country name. */
  resolveTarget(q: string): { region?: Region; item?: ItemRef; feature?: Feature<Geometry, any> } | null {
    if (!q) return null;
    const key = q.trim();
    const t = this.project.territories.find((x) => x.id === key || x.name.toLowerCase() === key.toLowerCase());
    if (t) {
      const rt = resolveTerritories(this.project, this.data, this.year, this.theme.palette).find((x) => x.territory.id === t.id);
      return { item: { type: 'territory', id: t.id }, region: rt?.region };
    }
    const m = this.project.markers.find((x) => x.id === key || x.name.toLowerCase() === key.toLowerCase());
    if (m) return { item: { type: 'marker', id: m.id } };
    const r = this.project.routes.find((x) => x.id === key || x.name?.toLowerCase() === key.toLowerCase());
    if (r) return { item: { type: 'route', id: r.id }, feature: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.points } } };
    const c = this.data.country(key.toUpperCase()) ?? this.countries().find((x) => x.name.toLowerCase() === key.toLowerCase() || x.props.longName?.toLowerCase() === key.toLowerCase());
    if (c) return { region: c };
    const hist = this.data.historicalNow(this.year);
    if (hist) {
      const [pol] = findPolities(hist, [key]);
      if (pol) return { region: pol };
    }
    return null;
  }

  countries(): Region[] {
    return (this.data.countries['50m'] ?? this.data.countries['110m'])?.regions ?? [];
  }

  // ---- Scenes & presenting -----------------------------------------------------------------------------

  async goToScene(index: number): Promise<void> {
    const s = this.project.scenes[index];
    if (!s) return;
    this.sceneIndex = index;
    this.emit('scene');
    const duration = s.duration ?? 2200;
    const jobs: Promise<void>[] = [];
    if (s.mode) jobs.push(this.setMode(s.mode));
    if (s.year != null) {
      // The scene's own caption takes priority over event captions passed on the way.
      jobs.push(this.setYear(s.year, { animate: Math.abs(s.year - this.year) > 0 ? duration : 0, events: false }));
      this.data.prefetchAround(s.year);
    }
    // Wait for the historical data the scene needs before fitting to a polity.
    if (s.year != null) {
      const snap = this.data.snapshotFor(s.year);
      if (snap) await this.data.loadHistorical(snap.year).catch(() => {});
    }
    const cam = this.sceneCamera(s, s.mode);
    if (cam) jobs.push(this.flyTo(cam, duration));
    this.highlights = s.highlight ?? [];
    this.selection = null;
    this.item = null;
    this.selectionAt = performance.now();
    if (s.title || s.caption) this.showCaption({ title: s.title, text: s.caption }, 0, true);
    else this.caption = null;
    this.emit('select');
    await Promise.all(jobs);
  }

  sceneCamera(s: Scene, mode?: ViewMode): Camera | null {
    if (s.fit) {
      const target = this.resolveTargetAt(s.fit, s.year ?? this.year);
      if (target) return this.fitCamera(target, s.padding ?? 0.12, 60, mode);
    }
    if (s.bbox) {
      const [w, so, e, n] = s.bbox;
      return this.fitCamera(boxFeature(w, so, e, n), s.padding ?? 0.06, 60, mode);
    }
    if (s.camera) return { lon: s.camera.lon ?? this.view.lon, lat: s.camera.lat ?? this.view.lat, zoom: s.camera.zoom ?? this.view.zoom };
    return null;
  }

  /** Like resolveTarget but for another year (scenes fit to the shape at their own year). */
  private resolveTargetAt(q: string, year: number): Region | Feature<Geometry, any> | null {
    const t = this.project.territories.find((x) => x.id === q || x.name.toLowerCase() === q.toLowerCase());
    if (t) {
      const rt = resolveTerritories(this.project, this.data, year, this.theme.palette).find((x) => x.territory.id === t.id);
      if (rt) return rt.region;
    }
    const hist = this.data.historicalNow(year);
    const snap = this.data.snapshotFor(year);
    if (hist && snap) {
      const [pol] = findPolities(hist, [q]);
      if (pol) return pol;
    }
    const r = this.resolveTarget(q);
    if (r?.region) return r.region;
    if (r?.feature) return r.feature;
    if (r?.item?.type === 'marker') {
      const m = this.findItem(r.item) as Marker;
      return boxFeature(m.lon - 4, m.lat - 4, m.lon + 4, m.lat + 4);
    }
    return null;
  }

  highlightRegions(): Region[] {
    if (!this.highlights.length) return [];
    const out: Region[] = [];
    const terr = resolveTerritories(this.project, this.data, this.year, this.theme.palette);
    const hist = this.data.historicalNow(this.year);
    for (const h of this.highlights) {
      const t = terr.find((x) => x.territory.id === h || x.territory.name === h);
      if (t) {
        out.push(t.region);
        continue;
      }
      const c = this.data.country(h.toUpperCase());
      if (c) {
        out.push(c);
        continue;
      }
      if (hist) out.push(...findPolities(hist, [h]));
    }
    return out;
  }

  nextScene(): Promise<void> {
    if (!this.project.scenes.length) return Promise.resolve();
    return this.goToScene(Math.min(this.project.scenes.length - 1, this.sceneIndex + 1));
  }

  prevScene(): Promise<void> {
    if (!this.project.scenes.length) return Promise.resolve();
    return this.goToScene(Math.max(0, this.sceneIndex - 1));
  }

  /** Plays every scene in order, holding each one. Resolves at the end (used for recording). */
  async playScenes(shouldStop: () => boolean = () => false): Promise<void> {
    for (let i = 0; i < this.project.scenes.length; i++) {
      if (shouldStop()) return;
      await this.goToScene(i);
      await wait(this.project.scenes[i].hold ?? 3000, shouldStop);
    }
  }

  setPresenting(on: boolean): void {
    this.presenting = on;
    document.body.classList.toggle('presenting', on);
    if (on && document.fullscreenElement == null) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (!on) this.clearScene();
    this.emit('present');
    setTimeout(() => this.resize(), 60);
  }

  clearScene(): void {
    this.highlights = [];
    if (this.caption?.sticky) this.caption = null;
    this.sceneIndex = -1;
    this.emit('scene');
    this.invalidate();
  }

  showCaption(c: { title?: string; text?: string }, ms: number, sticky = false): void {
    this.caption = { ...c, alpha: 0, until: ms ? performance.now() + ms : undefined, sticky };
    this.invalidate();
  }

  hideCaption(): void {
    this.caption = null;
    this.invalidate();
  }

  // ---- Drawing tools -------------------------------------------------------------------------------------

  setTool(tool: Tool): void {
    this.tool = tool;
    this.draft = tool === 'route' || tool === 'territory' ? { kind: tool, points: [], cursor: null } : null;
    this.stage.dataset.tool = tool;
    this.emit('tool');
    this.invalidate();
  }

  finishDraft(): void {
    const d = this.draft;
    if (!d) return;
    const y = Math.round(this.year);
    if (d.kind === 'route' && d.points.length >= 2) {
      const n = this.project.routes.length + 1;
      this.addItem('route', { id: uid('route'), name: `Route ${n}`, points: d.points.map(roundPt), arrow: true, path: 'geodesic' } as Route);
    } else if (d.kind === 'territory' && d.points.length >= 3) {
      const n = this.project.territories.length + 1;
      const ring = d.points.map(roundPt);
      ring.push(ring[0]);
      // GeoJSON polygons follow the right-hand rule in d3 (clockwise on screen); fix the winding if needed.
      let poly: Geometry = { type: 'Polygon', coordinates: [ring] };
      if (geoAreaSafe(poly) > 2 * Math.PI) poly = { type: 'Polygon', coordinates: [ring.slice().reverse()] };
      this.addItem('territory', { id: uid('territory'), name: `Area ${n}`, geometry: poly, from: y } as Territory);
    }
    this.setTool('select');
  }

  // ---- Frame loop ------------------------------------------------------------------------------------------

  resize(): void {
    const box = this.stage.getBoundingClientRect();
    let w = box.width;
    let h = box.height;
    if (this.aspect !== 'fill') {
      const [a, b] = this.aspect.split(':').map(Number);
      const r = a / b;
      if (w / h > r) w = h * r;
      else h = w / r;
    }
    this.cssW = Math.max(100, Math.round(w));
    this.cssH = Math.max(100, Math.round(h));
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    const dpr = this.recordScale ?? Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.projector.width = this.cssW;
    this.projector.height = this.cssH;
    this.updateInsets();
    this.invalidate();
  }

  updateInsets(): void {
    const clean = this.presenting || this.recordScale != null;
    this.projector.inset = clean ? { top: 0, right: 0, bottom: 0, left: 0 } : this.getInsets();
    this.invalidate();
  }

  setAspect(a: Aspect): void {
    this.aspect = a;
    this.stage.dataset.aspect = a;
    this.resize();
    this.emit('view');
  }

  get size(): { w: number; h: number } {
    return { w: this.cssW, h: this.cssH };
  }

  private loop(now: number): void {
    requestAnimationFrame((t) => this.loop(t));
    if (!this.data.countries['110m']) return;
    const dt = Math.min(100, now - (this.lastFrame || now));
    this.lastFrame = now;
    let active = false;

    for (const a of [...this.anims]) {
      const t = Math.min(1, (now - a.start) / a.duration);
      a.step(a.ease(t));
      if (t >= 1) {
        this.anims.delete(a);
        a.done();
      }
      active = true;
    }
    if (this.playing) {
      const next = this.year + (this.project.behaviour.playSpeed * dt) / 1000;
      if (next >= this.project.timeline.end) {
        this.setYearNow(this.project.timeline.end, true);
        this.pause();
      } else this.setYearNow(next, true);
      active = true;
    }
    if (this.project.behaviour.autoRotate && this.view.globe >= 1 && !this.interacting && !this.anims.size && !this.presenting) {
      this.view.lon = wrapLon(this.view.lon + dt * 0.004);
      active = true;
    }
    if (this.caption) {
      const target = this.caption.until && now > this.caption.until ? 0 : 1;
      const a = this.caption.alpha + (target - this.caption.alpha) * Math.min(1, dt / 160);
      if (Math.abs(a - this.caption.alpha) > 0.001) active = true;
      this.caption.alpha = a;
      if (target === 0 && a < 0.01) this.caption = null;
    }
    const selAge = now - this.selectionAt;
    if ((this.selection || this.highlights.length) && selAge < 700) active = true;
    if (this.project.markers.some((m) => m.pulse)) active = true;

    if (active || this.dirty) {
      this.dirty = false;
      try {
        this.render(this.ctx, this.canvas.width / this.cssW, now);
      } catch (e) {
        console.error(e);
      }
      if (active) this.emit('frame');
    }
  }

  render(ctx: CanvasRenderingContext2D, dpr: number, now = performance.now()): void {
    const year = Math.floor(this.year);
    const fast = this.interacting > 0 || [...this.anims].some((a) => (a as any).tag === 'camera') || this.view.globe % 1 !== 0;
    this.renderer.draw({
      ctx,
      w: this.cssW,
      h: this.cssH,
      dpr,
      view: this.view,
      projector: this.projector,
      theme: this.theme,
      year,
      layers: this.project.layers,
      data: this.data,
      fast,
      countries: this.data.countriesFor(this.view.zoom, fast),
      historical: this.data.historicalNow(year),
      provinces: this.focusCountry && this.project.layers.provinces ? this.data.provinces(this.focusCountry) : null,
      provincesOf: this.focusCountry,
      territories: resolveTerritories(this.project, this.data, year, this.theme.palette),
      markers: this.markersNow(year),
      routes: resolveRoutes(this.project, this.year),
      selection: this.selection,
      selectionAge: now - this.selectionAt,
      selectedItem: this.item?.id ?? null,
      highlights: this.highlightRegions(),
      hover: this.project.behaviour.hoverInfo ? this.hover : null,
      hoverItem: this.hoverItem,
      dim: this.project.behaviour.dimOthers,
      time: now,
      caption: this.caption,
      draft: this.draft,
    });
  }

  private markersNow(year: number): Marker[] {
    const ms = visibleMarkers(this.project, year);
    // Events with a place show a temporary marker while their caption is up.
    if (this.caption && this.caption.until) {
      const e = this.project.events.find((x) => x.title === this.caption!.title && x.lon != null);
      if (e) ms.push({ id: `event:${e.id}`, name: e.title, lon: e.lon!, lat: e.lat!, pulse: true, shape: 'ring', color: this.theme.accent });
    }
    return ms;
  }

  /** Renders the current view to a PNG at the given width (height follows the aspect ratio). */
  async exportPNG(width = 3840): Promise<Blob> {
    const scale = width / this.cssW;
    const c = document.createElement('canvas');
    c.width = Math.round(this.cssW * scale);
    c.height = Math.round(this.cssH * scale);
    const ctx = c.getContext('2d')!;
    // Full detail for stills.
    const saved = this.interacting;
    const inset = this.projector.inset;
    // Stills are framed on the whole picture, without room left for the editor's panels.
    this.interacting = 0;
    this.projector.inset = { top: 0, right: 0, bottom: 0, left: 0 };
    this.render(ctx, scale, performance.now() + 10000);
    this.projector.inset = inset;
    this.interacting = saved;
    this.invalidate();
    return new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
  }

  // ---- Input -------------------------------------------------------------------------------------------------

  private bindInput(): void {
    const el = this.canvas;
    const pointers = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number; t: number; moved: boolean } | null = null;
    let pinch: { d: number; zoom: number } | null = null;

    const local = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.view.zoom };
      }
      down = { ...p, t: performance.now(), moved: false };
      this.stopCameraAnims();
    });

    el.addEventListener('pointermove', (e) => {
      const p = local(e);
      const prev = pointers.get(e.pointerId);
      if (prev) {
        pointers.set(e.pointerId, p);
        if (pinch && pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          this.view.zoom = Math.max(0.6, Math.min(120, (pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d));
          this.invalidate();
          return;
        }
        if (down && !down.moved && Math.hypot(p.x - down.x, p.y - down.y) > 4) {
          down.moved = true;
          this.interacting++;
          if (this.caption?.sticky && !this.presenting) this.caption.until = performance.now();
        }
        if (down?.moved) {
          const s = this.projector.projection.scale();
          const k = 180 / Math.PI / s;
          const dx = p.x - prev.x;
          const dy = p.y - prev.y;
          this.view.lon = wrapLon(this.view.lon - dx * k);
          this.view.lat = clampLat(this.view.lat + dy * k, this.view.flat);
          this.invalidate();
          this.emit('view');
        }
        return;
      }
      this.updateHover(p.x, p.y, e);
    });

    const end = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!down) return;
      if (down.moved) {
        this.interacting = Math.max(0, this.interacting - 1);
        this.invalidate();
      } else if (pointers.size === 0 && e.type === 'pointerup') {
        const p = local(e);
        this.click(p.x, p.y, e);
      }
      if (pointers.size === 0) down = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => {
      this.hover = null;
      this.hoverItem = null;
      this.emit('hover', null);
      this.invalidate();
    });

    el.addEventListener('dblclick', (e) => {
      if (this.tool !== 'select') {
        this.finishDraft();
        return;
      }
      const p = local(e);
      const ll = this.projector.invert(p.x, p.y, this.view);
      if (ll) this.flyTo({ lon: ll[0], lat: ll[1], zoom: this.view.zoom * 2 }, 700);
    });

    let wheelTimer = 0;
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.stopCameraAnims();
        const p = local(e);
        const before = this.projector.invert(p.x, p.y, this.view);
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
        this.view.zoom = Math.max(0.6, Math.min(120, this.view.zoom * k));
        this.projector.update(this.view);
        const after = this.projector.invert(p.x, p.y, this.view);
        if (before && after) {
          this.view.lon = wrapLon(this.view.lon + (before[0] - after[0]));
          this.view.lat = clampLat(this.view.lat + (before[1] - after[1]), this.view.flat);
        }
        if (!wheelTimer) this.interacting++;
        clearTimeout(wheelTimer);
        wheelTimer = window.setTimeout(() => {
          wheelTimer = 0;
          this.interacting = Math.max(0, this.interacting - 1);
          this.invalidate();
        }, 160);
        this.invalidate();
        this.emit('view');
      },
      { passive: false },
    );
  }

  /** What is under a screen point. */
  pick(x: number, y: number): { item?: ItemRef; region?: Region; lonlat: LonLat | null } {
    for (const m of [...this.renderer.hitMarkers].reverse()) {
      if (Math.hypot(m.x - x, m.y - y) <= m.r && !m.id.startsWith('event:')) return { item: { type: 'marker', id: m.id }, lonlat: null };
    }
    for (const r of this.renderer.hitRoutes) {
      for (let i = 1; i < r.pts.length; i++) {
        if (distToSeg(x, y, r.pts[i - 1], r.pts[i]) < 6) return { item: { type: 'route', id: r.id }, lonlat: null };
      }
    }
    const ll = this.projector.invert(x, y, this.view);
    if (!ll) return { lonlat: null };
    const year = Math.floor(this.year);
    const terr = resolveTerritories(this.project, this.data, year, this.theme.palette);
    for (let i = terr.length - 1; i >= 0; i--) {
      if (contains(terr[i].region, ll)) return { item: { type: 'territory', id: terr[i].territory.id }, region: terr[i].region, lonlat: ll };
    }
    const countries = this.data.countriesFor(this.view.zoom, false).regions;
    const country = countries.find((r) => contains(r, ll));
    if (this.focusCountry && country?.id === this.focusCountry && this.project.layers.provinces) {
      const prov = this.data.provinces(this.focusCountry);
      const p = prov?.regions.find((r) => contains(r, ll));
      if (p && (this.selection?.kind === 'country' || this.selection?.kind === 'province')) return { region: p, lonlat: ll };
    }
    const b = this.project.layers.borders;
    if (b === 'historical' || (b === 'auto' && year < 2000)) {
      const hist = this.data.historicalNow(year);
      const pol = hist?.regions.find((r) => contains(r, ll));
      if (pol) return { region: pol, lonlat: ll };
      return { lonlat: ll };
    }
    return { region: country, lonlat: ll };
  }

  private hoverRaf = 0;
  private updateHover(x: number, y: number, e: PointerEvent): void {
    if (this.hoverRaf) return;
    this.hoverRaf = requestAnimationFrame(() => {
      this.hoverRaf = 0;
      if (this.draft) {
        this.draft.cursor = this.projector.invert(x, y, this.view);
        this.invalidate();
        return;
      }
      const hit = this.pick(x, y);
      const region = hit.item ? null : hit.region ?? null;
      const item = hit.item?.id ?? null;
      if (region?.key !== this.hover?.key || item !== this.hoverItem) {
        this.hover = region;
        this.hoverItem = item;
        this.invalidate();
      }
      this.emit('hover', { x: e.clientX, y: e.clientY, region, item: hit.item, lonlat: hit.lonlat });
    });
  }

  private click(x: number, y: number, _e: PointerEvent): void {
    if (this.presenting) {
      this.nextScene();
      return;
    }
    const ll = this.projector.invert(x, y, this.view);
    if (this.tool === 'marker') {
      if (!ll) return;
      const n = this.project.markers.length + 1;
      this.addItem('marker', { id: uid('marker'), name: `Marker ${n}`, lon: round(ll[0], 4), lat: round(ll[1], 4) } as Marker);
      this.setTool('select');
      return;
    }
    if (this.draft) {
      if (ll) this.draft.points.push(ll);
      this.invalidate();
      return;
    }
    if (this.caption?.sticky) this.caption.until = performance.now();
    this.highlights = [];
    const hit = this.pick(x, y);
    if (hit.item) {
      this.selectItem(hit.item);
      if (hit.item.type === 'territory' && this.project.behaviour.zoomOnSelect && hit.region) this.fitTo(hit.region);
      return;
    }
    if (!hit.region) {
      this.select(null, { fly: false });
      this.item = null;
      this.emit('select');
      return;
    }
    this.select(hit.region);
  }

  /** Goes one level up: province → country → world. */
  back(): void {
    if (this.draft && this.draft.points.length) {
      this.draft.points.pop();
      this.invalidate();
      return;
    }
    if (this.tool !== 'select') {
      this.setTool('select');
      return;
    }
    if (this.item) {
      this.selectItem(null);
      return;
    }
    if (this.selection?.kind === 'province' && this.focusCountry) {
      const c = this.data.country(this.focusCountry);
      if (c) {
        this.select(c);
        return;
      }
    }
    if (this.selection || this.highlights.length) {
      this.highlights = [];
      this.select(null);
      this.resetView();
    }
  }
}

/** A lon/lat box as a polygon. Wound clockwise, which d3 reads as the small area inside the ring. */
export function boxFeature(w: number, s: number, e: number, n: number): Feature<Geometry, any> {
  const ring: LonLat[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) ring.push([w, s + ((n - s) * i) / steps]);
  for (let i = 1; i <= steps; i++) ring.push([w + ((e - w) * i) / steps, n]);
  for (let i = 1; i <= steps; i++) ring.push([e, n - ((n - s) * i) / steps]);
  for (let i = 1; i <= steps; i++) ring.push([e - ((e - w) * i) / steps, s]);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

function contains(r: Region, ll: LonLat): boolean {
  const [w, s, e, n] = r.bbox;
  if (ll[1] < s - 0.01 || ll[1] > n + 0.01) return false;
  if (w <= e && (ll[0] < w - 0.01 || ll[0] > e + 0.01)) return false;
  return geoContains(r.feature as any, ll);
}

function distToSeg(px: number, py: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l)) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function round(v: number, d: number): number {
  const k = 10 ** d;
  return Math.round(v * k) / k;
}

function roundPt(p: LonLat): LonLat {
  return [round(p[0], 4), round(p[1], 4)];
}

import { geoArea } from 'd3-geo';
function geoAreaSafe(g: Geometry): number {
  return geoArea(g as any);
}

export function wait(ms: number, shouldStop: () => boolean = () => false): Promise<void> {
  return new Promise((res) => {
    const start = performance.now();
    const tick = () => (shouldStop() || performance.now() - start >= ms ? res() : setTimeout(tick, 50));
    tick();
  });
}
