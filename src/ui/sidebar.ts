import type { Studio, ItemType } from '../app/studio';
import type { AtlasApi } from '../app/api';
import { h, icon, field, toggle, segmented, modal, toast } from './dom';
import { THEMES, FONTS } from '../core/theme';
import { PROJECTIONS } from '../core/camera';
import { formatYear } from '../core/time';
import { listStored, deleteStored, uid, emptyProject } from '../core/project';
import { EXAMPLES } from '../examples';
import { AI_PROMPT } from './ai-prompt';
import type { BorderMode, FlatProjection, ThemeTokens } from '../core/types';
import type { Aspect } from '../app/studio';

type Tab = 'explore' | 'project' | 'scenes' | 'style';

export function sidebar(studio: Studio, api: AtlasApi): HTMLElement {
  let tab: Tab = 'explore';
  const body = h('div', { class: 'side-body' });
  const tabs = h('div', { class: 'tabs' });
  const el = h('aside', { class: 'sidebar panel' }, tabs, body);

  const tabDefs: { id: Tab; label: string; icon: any }[] = [
    { id: 'explore', label: 'Explore', icon: 'layers' },
    { id: 'project', label: 'Project', icon: 'folder' },
    { id: 'scenes', label: 'Scenes', icon: 'film' },
    { id: 'style', label: 'Style', icon: 'palette' },
  ];
  const renderTabs = () =>
    tabs.replaceChildren(
      ...tabDefs.map((t) =>
        h('button', { class: t.id === tab ? 'on' : '', onclick: () => { tab = t.id; render(); } }, icon(t.icon, 16), h('span', null, t.label)),
      ),
    );

  let searchState = '';
  const render = (opts: { source?: string } = {}) => {
    if (opts.source === 'sidebar') return;
    renderTabs();
    const scroll = body.scrollTop;
    const view = tab === 'explore' ? explore(studio, () => searchState, (v) => (searchState = v)) : tab === 'project' ? projectTab(studio, api) : tab === 'scenes' ? scenesTab(studio, api) : styleTab(studio);
    body.replaceChildren(view);
    body.scrollTop = scroll;
    const focus = body.querySelector<HTMLInputElement>('input[data-autofocus]');
    if (focus && opts.source === 'search') {
      focus.focus();
      focus.setSelectionRange(focus.value.length, focus.value.length);
    }
  };
  studio.on('project', (d) => (tab === 'explore' && d?.source !== 'layers' ? null : render(d ?? {})));
  studio.on('select', () => tab === 'project' || tab === 'scenes' ? render() : null);
  studio.on('scene', () => tab === 'scenes' && render());
  studio.on('data', () => tab === 'explore' && !searchState && render());
  let yearTimer = 0;
  studio.on('year', () => {
    if (tab !== 'explore' || searchState) return;
    clearTimeout(yearTimer);
    yearTimer = window.setTimeout(render, 250);
  });
  render();
  (el as any).show = (t: Tab) => {
    tab = t;
    render();
  };
  return el;
}

// ---- Explore --------------------------------------------------------------------------------------------

interface Hit {
  label: string;
  sub: string;
  go: () => void;
}

function search(studio: Studio, q: string): Hit[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const out: Hit[] = [];
  for (const r of studio.countries()) {
    if (r.name.toLowerCase().includes(s) || r.props.longName?.toLowerCase().includes(s) || r.id.toLowerCase() === s) {
      out.push({
        label: r.name,
        sub: `Country · ${r.props.continent ?? ''}`,
        go: () => {
          if (studio.year < 2000 && studio.project.layers.borders === 'auto') studio.setYear(Math.max(studio.year, 2010), { animate: 800 });
          studio.select(r);
        },
      });
    }
  }
  // Historical polities: name → years it appears in.
  const years = new Map<string, number[]>();
  for (const snap of studio.data.snapshots) {
    for (const n of snap.polities) {
      if (!n.toLowerCase().includes(s)) continue;
      if (!years.has(n)) years.set(n, []);
      years.get(n)!.push(snap.year);
    }
  }
  for (const [name, ys] of [...years].sort((a, b) => a[0].length - b[0].length).slice(0, 25)) {
    const range = ys.length > 1 ? `${formatYear(ys[0])} – ${formatYear(ys[ys.length - 1])}` : formatYear(ys[0]);
    out.push({
      label: name,
      sub: `Historical · ${range}`,
      go: async () => {
        const target = ys.find((y) => y <= studio.year && y >= studio.year - 150) ?? ys[Math.floor(ys.length / 2)] ?? ys[0];
        await studio.data.loadHistorical(target);
        if (studio.project.layers.borders === 'modern' || studio.project.layers.borders === 'none') studio.update((p) => (p.layers.borders = 'auto'), { source: 'layers' });
        await studio.setYear(target, { animate: 900 });
        const r = studio.resolveTarget(name);
        if (r?.region) studio.select(r.region);
      },
    });
  }
  for (const p of studio.data.places) {
    if (out.length > 60) break;
    if (p.name.toLowerCase().startsWith(s)) {
      out.push({ label: p.name, sub: `City · ${p.country}`, go: () => studio.flyTo({ lon: p.lon, lat: p.lat, zoom: Math.max(studio.view.zoom, 6) }) });
    }
  }
  for (const t of ['territories', 'markers', 'routes', 'events'] as const) {
    for (const it of studio.project[t] as any[]) {
      const name = it.name ?? it.title ?? '';
      if (name.toLowerCase().includes(s)) {
        const type = ({ territories: 'territory', markers: 'marker', routes: 'route', events: 'event' } as const)[t];
        out.unshift({ label: name, sub: `In project · ${type}`, go: () => studio.selectItem({ type, id: it.id }, { fly: true }) });
      }
    }
  }
  return out.slice(0, 40);
}

function explore(studio: Studio, getQ: () => string, setQ: (v: string) => void): HTMLElement {
  const results = h('div', { class: 'results' });
  const showResults = (q: string) => {
    const hits = search(studio, q);
    results.replaceChildren(
      ...hits.map((r) => h('button', { class: 'result', onclick: () => r.go() }, h('strong', null, r.label), h('span', null, r.sub))),
      q.trim().length >= 2 && !hits.length ? h('p', { class: 'muted small' }, 'Nothing found.') : '',
    );
  };
  const input = h('input', {
    type: 'search',
    class: 'search',
    placeholder: 'Search countries, empires, cities…',
    value: getQ(),
    'data-autofocus': true,
    oninput: () => {
      setQ(input.value);
      showResults(input.value);
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') (results.querySelector('.result') as HTMLButtonElement)?.click();
    },
  });
  showResults(getQ());
  const L = studio.project.layers;
  const set = (fn: () => void) => studio.update(fn, { source: 'layers' });
  const snap = studio.data.snapshotFor(studio.year);

  return h(
    'div',
    null,
    h('div', { class: 'search-wrap' }, icon('search', 16), input),
    results,
    h('h4', null, 'Borders'),
    segmented<BorderMode>(
      [
        { value: 'auto', label: 'Auto' },
        { value: 'historical', label: 'Historical' },
        { value: 'modern', label: 'Modern' },
        { value: 'none', label: 'None' },
      ],
      L.borders,
      (v) => set(() => (L.borders = v)),
    ),
    h(
      'p',
      { class: 'muted small' },
      L.borders === 'modern' || L.borders === 'none'
        ? 'Modern borders: Natural Earth.'
        : `Auto shows historical borders before 2000 and modern borders after. Showing the ${snap ? formatYear(snap.year) : ''} snapshot.`,
    ),
    h('h4', null, 'Layers'),
    toggle('Provinces & states', L.provinces, (v) => set(() => (L.provinces = v))),
    toggle('Cities', L.cities, (v) => set(() => (L.cities = v))),
    toggle('Rivers & lakes', L.rivers, (v) => set(() => (L.rivers = v))),
    toggle('Grid lines', L.graticule, (v) => set(() => (L.graticule = v))),
    toggle('Labels', L.labels, (v) => set(() => (L.labels = v))),
    toggle('Year on map', L.yearBadge, (v) => set(() => (L.yearBadge = v))),
    toggle('Captions on map', L.captions, (v) => set(() => (L.captions = v))),
    h('h4', null, 'Flat map projection'),
    h(
      'select',
      {
        onchange: (e: Event) => {
          studio.view.flat = (e.target as HTMLSelectElement).value as FlatProjection;
          studio.update((p) => (p.view.projection = studio.view.flat), { source: 'layers' });
          if (studio.view.globe >= 0.5) studio.setMode('flat');
        },
      },
      Object.entries(PROJECTIONS).map(([k, v]) => h('option', { value: k, selected: k === studio.view.flat }, v)),
    ),
    h(
      'p',
      { class: 'muted small credits' },
      'Modern borders, cities and water: Natural Earth (public domain). Historical borders: ',
      h('a', { href: 'https://github.com/aourednik/historical-basemaps', target: '_blank', rel: 'noopener' }, 'historical-basemaps'),
      ' by A. Ourednik (GPL-3.0). Historical borders are approximate; check them before relying on them.',
    ),
  );
}

// ---- Project ----------------------------------------------------------------------------------------------

function itemList(studio: Studio, type: ItemType, title: string, items: { id: string; name?: string; title?: string }[], sub: (x: any) => string, add?: () => void): HTMLElement {
  return h(
    'section',
    { class: 'list' },
    h('div', { class: 'list-head' }, h('h4', null, `${title}`, h('span', { class: 'count' }, String(items.length))), add ? h('button', { class: 'icon-btn sm', title: `Add ${type}`, onclick: add }, icon('plus', 15)) : null),
    items.map((it) =>
      h(
        'div',
        { class: `list-row ${studio.item?.id === it.id ? 'on' : ''}` },
        h('button', { class: 'list-main', onclick: () => studio.selectItem({ type, id: it.id }, { fly: true }) }, h('strong', null, it.name || it.title || '(untitled)'), h('span', null, sub(it))),
        h('button', { class: 'icon-btn sm ghost', title: 'Delete', onclick: () => studio.removeItem({ type, id: it.id }) }, icon('trash', 14)),
      ),
    ),
  );
}

const range = (x: { from?: number; to?: number }) =>
  x.from != null || x.to != null ? `${x.from != null ? formatYear(x.from) : '…'} – ${x.to != null ? formatYear(x.to) : '…'}` : 'Always';

function projectTab(studio: Studio, api: AtlasApi): HTMLElement {
  const p = studio.project;
  const desc = h('textarea', {
    rows: 2,
    placeholder: 'Description (optional)',
    value: p.description ?? '',
    onchange: () => studio.update((pp) => (pp.description = desc.value || undefined), { source: 'sidebar' }),
  });
  return h(
    'div',
    null,
    h(
      'div',
      { class: 'file-actions' },
      h('button', { class: 'btn', onclick: () => newProject(studio) }, 'New'),
      h('button', { class: 'btn', onclick: () => openDialog(studio) }, 'Open'),
      h('button', { class: 'btn', onclick: () => importFile(studio) }, 'Import'),
      h('button', { class: 'btn', onclick: () => pasteDialog(studio, api) }, icon('sparkle', 15), 'Paste JSON'),
    ),
    desc,
    itemList(studio, 'territory', 'Territories', p.territories, (t) => range(t), () => toast('Select a region on the map and choose “Add as territory”, or draw one with the Area tool.')),
    itemList(studio, 'marker', 'Markers', p.markers, (m) => range(m), () => studio.setTool('marker')),
    itemList(studio, 'route', 'Routes', p.routes, (r) => range(r), () => studio.setTool('route')),
    itemList(studio, 'event', 'Events', p.events, (e) => formatYear(e.year), () =>
      studio.addItem('event', { id: uid('event'), year: Math.round(studio.year), title: `Event in ${formatYear(studio.year)}` }),
    ),
    h(
      'section',
      { class: 'ai-box' },
      h('h4', null, icon('sparkle', 15), 'Build with AI'),
      h('p', { class: 'muted small' }, 'Copy the instructions, paste them into a chat with an AI with your request (“a timeline of the Roman Empire”), then paste the JSON it returns with “Paste JSON”.'),
      h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(AI_PROMPT).then(() => toast('AI instructions copied')) }, icon('copy', 15), 'Copy AI instructions'),
    ),
  );
}

function newProject(studio: Studio): void {
  studio.save();
  const p = emptyProject();
  p.view.camera = { lon: studio.view.lon, lat: studio.view.lat, zoom: 1 };
  studio.load(p);
  toast('New project started. The previous one is in Open.');
}

function openDialog(studio: Studio): void {
  studio.save();
  const stored = listStored();
  const list = h('div', { class: 'open-list' });
  const render = () =>
    list.replaceChildren(
      h('h4', null, 'Examples'),
      ...EXAMPLES.map((ex) =>
        h('button', { class: 'result', onclick: async () => { close(); const data = await (await fetch(ex.url)).json(); studio.load(data); } }, h('strong', null, ex.title), h('span', null, ex.description)),
      ),
      h('h4', null, 'Saved in this browser'),
      ...(stored.length
        ? listStored().map((s) =>
            h(
              'div',
              { class: 'list-row' },
              h('button', { class: 'list-main', onclick: () => { close(); studio.load(s.project, { id: s.id }); } }, h('strong', null, s.title), h('span', null, new Date(s.updated).toLocaleString())),
              h('button', { class: 'icon-btn sm ghost', title: 'Delete', onclick: () => { if (confirm(`Delete “${s.title}”?`)) { deleteStored(s.id); render(); } } }, icon('trash', 14)),
            ),
          )
        : [h('p', { class: 'muted small' }, 'Nothing saved yet. Projects save automatically as you work.')]),
    );
  render();
  const close = modal('Open', list);
}

function importFile(studio: Studio): void {
  const input = h('input', {
    type: 'file',
    accept: '.json,application/json,.geojson',
    onchange: async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (data.type === 'FeatureCollection' || data.type === 'Feature') {
          importGeoJSON(studio, data, f.name);
          return;
        }
        const warnings = studio.load(data);
        toast(warnings.length ? `Opened with ${warnings.length} warning(s) — see the console.` : 'Project opened', warnings.length ? 'warn' : 'info');
        warnings.forEach((w) => console.warn(w));
      } catch (e: any) {
        toast(`Could not read the file: ${e.message}`, 'warn');
      }
    },
  });
  input.click();
}

/** GeoJSON files become territories (polygons) and markers (points) in the current project. */
function importGeoJSON(studio: Studio, data: any, filename: string): void {
  const features = data.type === 'Feature' ? [data] : data.features ?? [];
  let t = 0;
  let m = 0;
  let r = 0;
  studio.update((p) => {
    for (const f of features) {
      const props = f.properties ?? {};
      const name = props.name ?? props.NAME ?? props.title ?? filename.replace(/\.\w+$/, '');
      const g = f.geometry;
      if (!g) continue;
      if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        p.territories.push({ id: uid('territory'), name, geometry: g, from: props.from, to: props.to, color: props.color });
        t++;
      } else if (g.type === 'Point') {
        p.markers.push({ id: uid('marker'), name, lon: g.coordinates[0], lat: g.coordinates[1], from: props.from, to: props.to });
        m++;
      } else if (g.type === 'LineString') {
        p.routes.push({ id: uid('route'), name, points: g.coordinates, from: props.from, to: props.to, arrow: true });
        r++;
      }
    }
  });
  toast(`Imported ${t} territories, ${m} markers, ${r} routes`);
}

function pasteDialog(studio: Studio, api: AtlasApi): void {
  const ta = h('textarea', { class: 'mono', rows: 14, placeholder: '{ "title": "...", "territories": [...], "markers": [...] }' });
  let mode: 'replace' | 'merge' = 'replace';
  modal(
    'Paste project JSON',
    h(
      'div',
      null,
      h('p', { class: 'muted small' }, 'Paste a project written by you or by an AI. Code fences and text around the JSON are ignored.'),
      ta,
      field(
        'How to add it',
        segmented(
          [
            { value: 'replace', label: 'Replace project' },
            { value: 'merge', label: 'Add to current project' },
          ],
          mode,
          (v) => (mode = v),
        ),
      ),
    ),
    [
      {
        label: 'Load',
        primary: true,
        onclick: () => {
          const text = ta.value;
          const start = text.indexOf('{');
          const end = text.lastIndexOf('}');
          let data: any;
          try {
            data = JSON.parse(text.slice(start, end + 1));
          } catch (e: any) {
            toast(`That is not valid JSON: ${e.message}`, 'warn', 5000);
            return false;
          }
          const warnings = mode === 'replace' ? studio.load(data) : api.merge(data);
          warnings.forEach((w) => console.warn(w));
          toast(warnings.length ? `Loaded with ${warnings.length} warning(s): ${warnings[0]}` : 'Loaded', warnings.length ? 'warn' : 'info', 5000);
          if (mode === 'replace' && studio.project.scenes.length) setTimeout(() => studio.goToScene(0), 300);
        },
      },
    ],
  );
  setTimeout(() => ta.focus(), 50);
}

// ---- Scenes ------------------------------------------------------------------------------------------------

function scenesTab(studio: Studio, _api: AtlasApi): HTMLElement {
  const scenes = studio.project.scenes;
  const capture = () => {
    const sel = studio.selection;
    studio.addItem('scene', {
      id: uid('scene'),
      title: sel ? sel.name : `Scene ${scenes.length + 1}`,
      year: Math.round(studio.year),
      mode: studio.view.globe >= 0.5 ? 'globe' : 'flat',
      camera: { lon: +studio.view.lon.toFixed(3), lat: +studio.view.lat.toFixed(3), zoom: +studio.view.zoom.toFixed(3) },
      highlight: sel ? [sel.kind === 'territory' ? sel.id : sel.kind === 'country' ? sel.id : sel.name] : undefined,
    });
  };
  return h(
    'div',
    null,
    h('p', { class: 'muted small' }, 'Scenes are the steps of a presentation: a camera position, a year and a caption. Set up the map, then add it as a scene. Present with ← →.'),
    h(
      'div',
      { class: 'file-actions' },
      h('button', { class: 'btn primary', onclick: capture }, icon('camera', 15), 'Add current view'),
      h('button', { class: 'btn', disabled: !scenes.length, onclick: () => studio.playScenes() }, icon('play', 13), 'Play all'),
    ),
    h(
      'ol',
      { class: 'scenes' },
      scenes.map((s, i) =>
        h(
          'li',
          { class: `${studio.sceneIndex === i ? 'current' : ''} ${studio.item?.id === s.id ? 'on' : ''}` },
          h('span', { class: 'num' }, String(i + 1)),
          h(
            'button',
            { class: 'list-main', onclick: () => { studio.goToScene(i); studio.item = { type: 'scene', id: s.id }; studio.emit('select'); } },
            h('strong', null, s.title || '(untitled)'),
            h('span', null, [s.year != null ? formatYear(s.year) : '', s.caption ? `· ${s.caption.slice(0, 60)}` : ''].join(' ')),
          ),
          h(
            'div',
            { class: 'row-tools' },
            h('button', { class: 'icon-btn sm ghost', title: 'Move up', disabled: i === 0, onclick: () => studio.moveItem({ type: 'scene', id: s.id }, -1) }, icon('up', 14)),
            h('button', { class: 'icon-btn sm ghost', title: 'Move down', disabled: i === scenes.length - 1, onclick: () => studio.moveItem({ type: 'scene', id: s.id }, 1) }, icon('down', 14)),
            h('button', { class: 'icon-btn sm ghost', title: 'Delete', onclick: () => studio.removeItem({ type: 'scene', id: s.id }) }, icon('trash', 14)),
          ),
        ),
      ),
    ),
    !scenes.length ? h('p', { class: 'empty' }, 'No scenes yet.') : null,
  );
}

// ---- Style ----------------------------------------------------------------------------------------------------

function styleTab(studio: Studio): HTMLElement {
  const p = studio.project;
  const t = studio.theme;
  const setToken = (k: keyof ThemeTokens, v: any) => studio.update((pp) => (pp.theme.overrides = { ...(pp.theme.overrides ?? {}), [k]: v }), { source: 'sidebar' });
  const color = (label: string, k: keyof ThemeTokens) =>
    h('label', { class: 'swatch' }, h('input', { type: 'color', value: toHex(t[k] as string), onchange: (e: Event) => setToken(k, (e.target as HTMLInputElement).value) }), h('span', null, label));
  const B = p.behaviour;
  const setB = (fn: () => void) => studio.update(fn, { source: 'sidebar' });
  const fontName = Object.entries(FONTS).find(([, v]) => v === t.font)?.[0] ?? 'Sans';
  return h(
    'div',
    null,
    h('h4', null, 'Theme'),
    h(
      'div',
      { class: 'themes' },
      Object.entries(THEMES).map(([id, th]) =>
        h(
          'button',
          { class: `theme-card ${p.theme.preset === id ? 'on' : ''}`, onclick: () => studio.update((pp) => (pp.theme = { preset: id })) },
          h('span', { class: 'theme-preview', style: { background: th.ocean } }, h('i', { style: { background: th.land, borderColor: th.border } }), h('b', { style: { background: th.highlight } })),
          th.name,
        ),
      ),
    ),
    h('h4', null, 'Colors'),
    h('div', { class: 'swatches' }, color('Highlight', 'highlight'), color('Accent', 'accent'), color('Land', 'land'), color('Ocean', 'ocean'), color('Background', 'background'), color('Borders', 'border'), color('Markers', 'marker'), color('Routes', 'route')),
    h('h4', null, 'Type'),
    segmented(
      Object.keys(FONTS).map((f) => ({ value: f, label: f })),
      fontName,
      (v) => studio.update((pp) => (pp.theme.overrides = { ...(pp.theme.overrides ?? {}), font: FONTS[v], headingFont: FONTS[v] }), { source: 'sidebar' }),
    ),
    toggle('Uppercase region names', t.labelCase === 'upper', (v) => setToken('labelCase', v ? 'upper' : 'normal')),
    field('Highlight glow', h('input', { type: 'range', min: 0, max: 40, value: t.glow, onchange: (e: Event) => setToken('glow', +(e.target as HTMLInputElement).value) })),
    field('Historical color strength', h('input', { type: 'range', min: 0, max: 100, value: Math.round(t.polityTint * 100), onchange: (e: Event) => setToken('polityTint', +(e.target as HTMLInputElement).value / 100) })),
    p.theme.overrides ? h('button', { class: 'btn ghost', onclick: () => studio.update((pp) => delete pp.theme.overrides) }, 'Reset colors and type to the theme') : null,
    h('h4', null, 'Frame'),
    segmented<Aspect>(
      [
        { value: 'fill', label: 'Fill' },
        { value: '16:9', label: '16:9' },
        { value: '9:16', label: '9:16' },
        { value: '1:1', label: '1:1' },
        { value: '4:3', label: '4:3' },
      ],
      studio.aspect,
      (v) => studio.setAspect(v),
    ),
    h('p', { class: 'muted small' }, 'Fix the frame shape for videos and slides (9:16 for vertical video).'),
    h('h4', null, 'Behaviour'),
    toggle('Zoom to a region when selected', B.zoomOnSelect, (v) => setB(() => (B.zoomOnSelect = v))),
    toggle('Fade everything else', B.dimOthers, (v) => setB(() => (B.dimOthers = v))),
    toggle('Show names on hover', B.hoverInfo, (v) => setB(() => (B.hoverInfo = v))),
    toggle('Rotate the globe when idle', B.autoRotate, (v) => setB(() => (B.autoRotate = v))),
  );
}

function toHex(c: string): string {
  if (c.startsWith('#')) return c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join('')}` : c.slice(0, 7);
  const m = c.match(/\d+/g);
  if (!m) return '#000000';
  return `#${m.slice(0, 3).map((x) => (+x).toString(16).padStart(2, '0')).join('')}`;
}
