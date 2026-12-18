/**
 * window.atlas: a small scripting API so the map can be driven from the browser console, from a
 * page that embeds it, or by an AI agent controlling the browser. Every method is safe to call with
 * loose input; anything that changes the project goes through undo.
 */
import type { Studio } from './studio';
import type { Recorder, RecordOptions } from './recorder';
import type { Camera, Marker, Project, Route, Scene, Territory, ThemeTokens, TimelineEvent, ViewMode } from '../core/types';
import { normalizeProject, uid, download, fileSafe, encodeShare } from '../core/project';
import { THEMES } from '../core/theme';
import { formatYear } from '../core/time';

export function createApi(studio: Studio, recorder: Recorder) {
  const one = <T,>(type: 'markers' | 'routes' | 'territories' | 'events' | 'scenes', item: any): T => {
    // Run a single item through the same normalizer as whole projects.
    const { project, warnings } = normalizeProject({ [type]: [item] });
    warnings.forEach((w) => console.warn(`[atlas] ${w}`));
    const out = (project as any)[type][0];
    if (!out) throw new Error(`[atlas] invalid ${type.slice(0, -1)}: ${warnings.join('; ')}`);
    if (!item.id) out.id = uid(type.slice(0, -1));
    return out as T;
  };
  const typeOf = { markers: 'marker', routes: 'route', territories: 'territory', events: 'event', scenes: 'scene' } as const;
  const add = <T extends { id: string }>(type: keyof typeof typeOf, item: any): T => {
    const x = one<T>(type, item);
    return studio.addItem(typeOf[type], x, { select: false });
  };

  return {
    version: 1,
    help(): string {
      const text = `Atlas Studio API — see docs/AI-GUIDE.md
  atlas.load(projectOrUrl)        replace the project (object or URL to JSON); returns warnings
  atlas.merge(partialProject)     add territories/markers/routes/events/scenes to the current project
  atlas.getProject()              current project as plain JSON
  atlas.setYear(y, ms?)           go to a year (negative = BC), optionally animated
  atlas.play() / atlas.pause()    timeline playback
  atlas.flyTo({lon,lat,zoom}, ms) move the camera
  atlas.fit(target, ms?)          frame a country code, territory, marker or polity name
  atlas.select(target)            select and highlight (null clears)
  atlas.setMode('globe'|'flat')   switch view
  atlas.addMarker/addRoute/addTerritory/addEvent/addScene(obj)
  atlas.update(id, patch) / atlas.remove(id)
  atlas.scene(i) / next() / prev() / present(on)
  atlas.polities(year?)           names available in the historical borders for a year
  atlas.countries()               modern country codes and names
  atlas.setTheme(preset|overrides) presets: ${Object.keys(THEMES).join(', ')}
  atlas.exportPNG(width?) / atlas.exportJSON() / atlas.shareLink()
  atlas.record({mode:'scenes'|'timeline', width:1920, fps:30})`;
      console.log(text);
      return text;
    },
    async load(input: Partial<Project> | string): Promise<string[]> {
      const data = typeof input === 'string' ? await (await fetch(input)).json() : input;
      const warnings = studio.load(data);
      warnings.forEach((w) => console.warn(`[atlas] ${w}`));
      return warnings;
    },
    merge(input: Partial<Project>): string[] {
      const { project, warnings } = normalizeProject({ ...input, title: 'x' });
      studio.update((p) => {
        for (const k of ['territories', 'markers', 'routes', 'events', 'scenes'] as const) {
          const existing = new Set((p[k] as { id: string }[]).map((x) => x.id));
          for (const it of project[k] as { id: string }[]) {
            if (existing.has(it.id)) it.id = `${it.id}-${uid('x').slice(-4)}`;
            (p[k] as any[]).push(it);
          }
        }
        p.events.sort((a, b) => a.year - b.year);
        if (input.timeline) {
          p.timeline.start = Math.min(p.timeline.start, project.timeline.start);
          p.timeline.end = Math.max(p.timeline.end, project.timeline.end);
        }
      });
      return warnings;
    },
    getProject(): Project {
      studio.save();
      return JSON.parse(JSON.stringify(studio.project));
    },
    get year(): number {
      return Math.floor(studio.year);
    },
    yearLabel: (y?: number) => formatYear(y ?? studio.year),
    setYear: (y: number, ms = 0) => studio.setYear(y, { animate: ms }),
    play: () => studio.play(),
    pause: () => studio.pause(),
    get camera(): Camera {
      return { lon: studio.view.lon, lat: studio.view.lat, zoom: studio.view.zoom };
    },
    flyTo: (c: Partial<Camera>, ms = 1800) => studio.flyTo(c, ms),
    async fit(target: string, ms = 1600): Promise<boolean> {
      const r = studio.resolveTarget(target);
      if (r?.region) await studio.fitTo(r.region, { duration: ms });
      else if (r?.feature) await studio.fitTo(r.feature, { duration: ms });
      else if (r?.item) await studio.flyToItem(r.item);
      return !!r;
    },
    select(target: string | null): boolean {
      if (!target) {
        studio.select(null, { fly: false });
        studio.selectItem(null);
        return true;
      }
      const r = studio.resolveTarget(target);
      if (r?.item) studio.selectItem(r.item, { fly: true });
      else if (r?.region) studio.select(r.region);
      return !!r;
    },
    setMode: (m: ViewMode) => studio.setMode(m),
    addMarker: (m: Partial<Marker>) => add<Marker>('markers', m),
    addRoute: (r: Partial<Route>) => add<Route>('routes', r),
    addTerritory: (t: Partial<Territory>) => add<Territory>('territories', t),
    addEvent: (e: Partial<TimelineEvent>) => add<TimelineEvent>('events', e),
    addScene: (s: Partial<Scene>) => add<Scene>('scenes', s),
    update(id: string, patch: Record<string, any>): boolean {
      for (const type of ['marker', 'route', 'territory', 'event', 'scene'] as const) {
        if (studio.findItem({ type, id })) {
          studio.patchItem({ type, id }, patch);
          return true;
        }
      }
      return false;
    },
    remove(id: string): boolean {
      for (const type of ['marker', 'route', 'territory', 'event', 'scene'] as const) {
        if (studio.findItem({ type, id })) {
          studio.removeItem({ type, id });
          return true;
        }
      }
      return false;
    },
    scene: (i: number) => studio.goToScene(i),
    next: () => studio.nextScene(),
    prev: () => studio.prevScene(),
    present: (on = true) => studio.setPresenting(on),
    polities(year?: number): string[] {
      return studio.data.snapshotFor(year ?? studio.year)?.polities ?? [];
    },
    snapshots(): number[] {
      return studio.data.snapshots.map((s) => s.year);
    },
    countries(): { id: string; name: string; continent: string }[] {
      return studio.countries().map((r) => ({ id: r.id, name: r.name, continent: r.props.continent }));
    },
    setTheme(t: string | Partial<ThemeTokens>): void {
      studio.update((p) => {
        if (typeof t === 'string') p.theme = { preset: t.toLowerCase() };
        else p.theme.overrides = { ...(p.theme.overrides ?? {}), ...t };
      });
    },
    async exportPNG(width = 3840): Promise<Blob> {
      const b = await studio.exportPNG(width);
      download(`${fileSafe(studio.project.title)}.png`, b);
      return b;
    },
    exportJSON(): void {
      studio.save();
      download(`${fileSafe(studio.project.title)}.atlas.json`, JSON.stringify(studio.project, null, 2));
    },
    async shareLink(): Promise<string> {
      studio.save();
      const url = new URL(location.href);
      url.search = '';
      url.hash = `p=${await encodeShare(studio.project)}`;
      return url.toString();
    },
    record: (o: Partial<RecordOptions> = {}) => recorder.record({ mode: o.mode ?? 'scenes', width: o.width ?? 1920, fps: o.fps ?? 30 }),
    stopRecording: () => recorder.stop(),
    /** Direct access for advanced use. */
    studio,
  };
}

export type AtlasApi = ReturnType<typeof createApi>;
