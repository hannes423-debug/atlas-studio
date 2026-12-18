import type { Studio, ItemRef } from '../app/studio';
import type { Region } from '../core/data';
import { h, icon, field, toggle, toast } from './dom';
import { formatYear, parseYear } from '../core/time';
import { uid } from '../core/project';
import { colorFor } from '../core/theme';
import type { Marker, Route, Scene, Territory, TimelineEvent } from '../core/types';

/** The right-hand panel: details and editing for whatever is selected. */
export function inspector(studio: Studio): HTMLElement {
  const el = h('aside', { class: 'inspector panel' });
  const render = (d?: { source?: string }) => {
    if (d?.source === 'inspector') return;
    const ref = studio.item;
    let content: HTMLElement | null = null;
    if (ref) {
      const it = studio.findItem(ref);
      if (it) content = itemEditor(studio, ref, it as any);
    } else if (studio.selection) {
      content = regionInfo(studio, studio.selection);
    }
    el.classList.toggle('open', !!content && !studio.presenting);
    if (content) el.replaceChildren(content);
  };
  studio.on('select', render);
  studio.on('project', render);
  studio.on('present', render);
  studio.on('data', () => !studio.item && studio.selection?.kind === 'country' && render());
  return el;
}

function header(title: string, kind: string, onClose: () => void): HTMLElement {
  return h('div', { class: 'insp-head' }, h('div', null, h('span', { class: 'kind' }, kind), h('h3', null, title)), h('button', { class: 'icon-btn sm', title: 'Close (Esc)', onclick: onClose }, icon('close', 16)));
}

function fmtPop(n: number): string {
  if (!n) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} billion`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} million`;
  return n.toLocaleString('en-US');
}

function regionInfo(studio: Studio, r: Region): HTMLElement {
  const close = () => studio.back();
  const facts: [string, string][] = [];
  let kind = 'Region';
  const year = Math.floor(studio.year);
  if (r.kind === 'country') {
    kind = r.props.kind && r.props.kind !== 'Sovereign country' ? r.props.kind : 'Country';
    facts.push(['Continent', r.props.continent], ['Region', r.props.subregion], ['Population', fmtPop(r.props.pop)], ['Code', r.id]);
  } else if (r.kind === 'province') {
    kind = r.props.kind || 'Province';
    const c = studio.data.country(r.props.country);
    facts.push(['Country', c?.name ?? r.props.country]);
  } else if (r.kind === 'polity') {
    kind = 'Historical polity';
    const snap = studio.data.snapshotFor(year);
    facts.push(['Borders as of', snap ? formatYear(snap.year) : '—']);
    if (r.props.subjectTo && r.props.subjectTo !== r.name) facts.push(['Under', r.props.subjectTo]);
    if (r.props.partOf) facts.push(['Part of', r.props.partOf]);
    facts.push(['Border precision', ['', 'Approximate', 'Moderate', 'Legally defined'][r.props.precision ?? 1] ?? 'Approximate']);
    const appears = studio.data.snapshots.filter((s) => s.polities.includes(r.name)).map((s) => s.year);
    if (appears.length) facts.push(['In the data', appears.length > 1 ? `${formatYear(appears[0])} – ${formatYear(appears[appears.length - 1])}` : formatYear(appears[0])]);
  }

  const addAsTerritory = () => {
    const t: Territory = { id: uid('territory'), name: r.name, color: colorFor(r.name, studio.theme.palette) };
    if (r.kind === 'polity') {
      // Follow the polity through every snapshot it appears in.
      t.historical = [r.name];
      const appears = studio.data.snapshots.filter((s) => s.polities.includes(r.name)).map((s) => s.year);
      if (appears.length) {
        t.from = appears[0];
        const next = studio.data.snapshots.find((s) => s.year > appears[appears.length - 1]);
        t.to = next ? next.year - 1 : undefined;
      }
    } else if (r.kind === 'country') t.regions = [r.id];
    else t.geometry = r.feature.geometry;
    studio.addItem('territory', t);
    toast(`Added “${r.name}” to the project`);
  };

  const provinces = r.kind === 'country' ? studio.data.provinces(r.id) : null;
  return h(
    'div',
    null,
    header(r.name, kind, close),
    h('dl', { class: 'facts' }, facts.filter(([, v]) => v).map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    h(
      'div',
      { class: 'insp-actions' },
      h('button', { class: 'btn primary', onclick: addAsTerritory }, icon('plus', 15), 'Add as territory'),
      h('button', { class: 'btn', onclick: () => studio.fitTo(r) }, 'Zoom to'),
      h(
        'button',
        {
          class: 'btn',
          title: 'Add a scene that shows this region',
          onclick: () =>
            studio.addItem('scene', {
              id: uid('scene'),
              title: r.name,
              year: Math.round(studio.year),
              fit: r.kind === 'polity' ? r.name : r.kind === 'country' ? r.id : undefined,
              camera: r.kind === 'province' ? { ...studio.fitCamera(r) } : undefined,
              highlight: [r.kind === 'polity' ? r.name : r.id],
              mode: studio.view.globe >= 0.5 ? 'globe' : 'flat',
            } as Scene),
        },
        icon('camera', 15),
        'Scene',
      ),
    ),
    provinces && provinces.regions.length > 1
      ? h(
          'section',
          { class: 'list' },
          h('h4', null, 'Provinces & states', h('span', { class: 'count' }, String(provinces.regions.length))),
          h('div', { class: 'chips' }, provinces.regions.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => h('button', { class: 'chip', onclick: () => studio.select(p) }, p.name))),
        )
      : null,
  );
}

// ---- Item editors ------------------------------------------------------------------------------------------------

function yearInput(value: number | undefined, onchange: (v: number | undefined) => void, placeholder = '—'): HTMLInputElement {
  const input = h('input', {
    value: value != null ? formatYear(value) : '',
    placeholder,
    onchange: () => {
      const t = input.value.trim();
      if (!t) return onchange(undefined);
      const y = parseYear(t);
      if (y == null) {
        toast('Years look like 1492, 27 BC or -500', 'warn');
        input.value = value != null ? formatYear(value) : '';
        return;
      }
      input.value = formatYear(y);
      onchange(y);
    },
  });
  return input;
}

function text(value: string | undefined, onchange: (v: string) => void, opts: { multiline?: boolean; placeholder?: string } = {}): HTMLElement {
  if (opts.multiline) {
    const ta = h('textarea', { rows: 3, value: value ?? '', placeholder: opts.placeholder ?? '', onchange: () => onchange(ta.value) });
    return ta;
  }
  const i = h('input', { value: value ?? '', placeholder: opts.placeholder ?? '', onchange: () => onchange(i.value) });
  return i;
}

function color(value: string | undefined, fallback: string, onchange: (v: string) => void): HTMLElement {
  return h('input', { type: 'color', class: 'color', value: value ?? fallback, onchange: (e: Event) => onchange((e.target as HTMLInputElement).value) });
}

function select<T extends string>(value: T | undefined, options: [T, string][], onchange: (v: T) => void): HTMLElement {
  return h('select', { onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value as T) }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
}

function num(value: number | undefined, onchange: (v: number | undefined) => void, opts: { step?: number; min?: number; max?: number } = {}): HTMLElement {
  const i = h('input', { type: 'number', value: value ?? '', step: opts.step ?? 1, min: opts.min, max: opts.max, onchange: () => onchange(i.value === '' ? undefined : +i.value) });
  return i;
}

function itemEditor(studio: Studio, ref: ItemRef, it: any): HTMLElement {
  const set = (patch: Record<string, any>) => studio.patchItem(ref, patch, 'inspector');
  const close = () => studio.selectItem(null);
  const del = h('button', { class: 'btn danger ghost', onclick: () => studio.removeItem(ref) }, icon('trash', 15), 'Delete');
  const kinds = { marker: 'Marker', route: 'Route', territory: 'Territory', event: 'Event', scene: 'Scene' };
  const title = it.name ?? it.title ?? '';
  const timeRow = (from = 'from', to = 'to') =>
    h('div', { class: 'two' }, field('From', yearInput(it[from], (v) => set({ [from]: v }), 'Always')), field('To', yearInput(it[to], (v) => set({ [to]: v }), 'Always')));
  let body: (HTMLElement | null)[] = [];

  if (ref.type === 'marker') {
    const m = it as Marker;
    body = [
      field('Name', text(m.name, (v) => set({ name: v }))),
      field('Description', text(m.description, (v) => set({ description: v }), { multiline: true })),
      timeRow(),
      h('div', { class: 'two' }, field('Longitude', num(m.lon, (v) => v != null && set({ lon: v }), { step: 0.01 })), field('Latitude', num(m.lat, (v) => v != null && set({ lat: v }), { step: 0.01 }))),
      h(
        'div',
        { class: 'two' },
        field('Shape', select(m.shape ?? 'dot', [['dot', 'Dot'], ['ring', 'Ring'], ['square', 'Square'], ['diamond', 'Diamond'], ['star', 'Star'], ['pin', 'Pin']], (v) => set({ shape: v }))),
        field('Size', num(m.size ?? 5, (v) => set({ size: v }), { min: 2, max: 20 })),
      ),
      field('Color', color(m.color, studio.theme.marker, (v) => set({ color: v }))),
      toggle('Pulse', !!m.pulse, (v) => set({ pulse: v || undefined })),
      toggle('Hide label', !!m.hideLabel, (v) => set({ hideLabel: v || undefined })),
    ];
  } else if (ref.type === 'route') {
    const r = it as Route;
    body = [
      field('Name', text(r.name, (v) => set({ name: v }))),
      field('Description', text(r.description, (v) => set({ description: v }), { multiline: true })),
      h('div', { class: 'two' }, field('Starts', yearInput(r.from, (v) => set({ from: v }), 'Always')), field('Complete by', yearInput(r.to, (v) => set({ to: v }), '—'))),
      field('Disappears after', yearInput(r.until, (v) => set({ until: v }), 'Never'), 'Between “Starts” and “Complete by” the line grows along its path.'),
      h(
        'div',
        { class: 'two' },
        field('Style', select(r.style ?? 'solid', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], (v) => set({ style: v }))),
        field('Width', num(r.width ?? 2, (v) => set({ width: v }), { min: 0.5, max: 12, step: 0.5 })),
      ),
      field('Path', select(r.path ?? 'geodesic', [['geodesic', 'Follow the earth (great circle)'], ['straight', 'Straight on the map']], (v) => set({ path: v }))),
      field('Color', color(r.color, studio.theme.route, (v) => set({ color: v }))),
      toggle('Arrowhead', r.arrow !== false, (v) => set({ arrow: v })),
      h('p', { class: 'muted small' }, `${r.points.length} points`),
    ];
  } else if (ref.type === 'territory') {
    const t = it as Territory;
    body = [
      field('Name', text(t.name, (v) => set({ name: v }))),
      field('Description', text(t.description, (v) => set({ description: v }), { multiline: true })),
      timeRow(),
      h(
        'div',
        { class: 'two' },
        field('Color', color(t.color, colorFor(t.name, studio.theme.palette), (v) => set({ color: v }))),
        field('Opacity', h('input', { type: 'range', min: 0, max: 100, value: Math.round((t.opacity ?? 0.42) * 100), onchange: (e: Event) => set({ opacity: +(e.target as HTMLInputElement).value / 100 }) })),
      ),
      field(
        'Historical polities',
        text((t.historical ?? []).join(', '), (v) => set({ historical: v.trim() ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined }), { placeholder: 'e.g. Roman Empire, Rome' }),
        'Names from the historical borders; the shape follows them through time.',
      ),
      field(
        'Modern countries',
        text((t.regions ?? []).join(', '), (v) => set({ regions: v.trim() ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : undefined }), { placeholder: 'e.g. ITA, FRA, ESP' }),
      ),
      t.geometry ? h('p', { class: 'muted small' }, 'Has a drawn or imported shape.') : null,
      t.states?.length ? h('p', { class: 'muted small' }, `${t.states.length} dated shape changes (edit in the JSON).`) : null,
      toggle('Hide label', !!t.hideLabel, (v) => set({ hideLabel: v || undefined })),
    ];
  } else if (ref.type === 'event') {
    const e = it as TimelineEvent;
    body = [
      field('Title', text(e.title, (v) => set({ title: v }))),
      field('Year', yearInput(e.year, (v) => v != null && set({ year: v }))),
      field('Description', text(e.description, (v) => set({ description: v }), { multiline: true })),
      h(
        'div',
        { class: 'two' },
        field('Longitude', num(e.lon, (v) => set({ lon: v }), { step: 0.01 })),
        field('Latitude', num(e.lat, (v) => set({ lat: v }), { step: 0.01 })),
      ),
      h('button', { class: 'btn', onclick: () => set({ lon: +studio.view.lon.toFixed(3), lat: +studio.view.lat.toFixed(3) }) }, 'Use the map center as the place'),
    ];
  } else if (ref.type === 'scene') {
    const s = it as Scene;
    const idx = studio.project.scenes.indexOf(s);
    body = [
      field('Title', text(s.title, (v) => set({ title: v }))),
      field('Caption', text(s.caption, (v) => set({ caption: v }), { multiline: true })),
      h('div', { class: 'two' }, field('Year', yearInput(s.year, (v) => set({ year: v }), 'Keep')), field('View', select(s.mode ?? 'keep' as any, [['keep' as any, 'Keep'], ['globe', 'Globe'], ['flat', 'Map']], (v) => set({ mode: (v as string) === 'keep' ? undefined : v })))),
      h(
        'div',
        { class: 'two' },
        field('Flight (s)', num(s.duration != null ? s.duration / 1000 : 2.2, (v) => set({ duration: v != null ? v * 1000 : undefined }), { step: 0.1, min: 0 })),
        field('Hold (s)', num(s.hold != null ? s.hold / 1000 : 3, (v) => set({ hold: v != null ? v * 1000 : undefined }), { step: 0.5, min: 0 })),
      ),
      field('Frame', text(s.fit, (v) => set({ fit: v || undefined }), { placeholder: 'Country code, territory or polity' }), 'Leave empty to use the saved camera.'),
      field('Highlight', text((s.highlight ?? []).join(', '), (v) => set({ highlight: v.trim() ? v.split(',').map((x) => x.trim()) : undefined }))),
      h(
        'div',
        { class: 'insp-actions' },
        h('button', { class: 'btn', onclick: () => studio.goToScene(idx) }, icon('play', 12), 'Preview'),
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              set({ camera: { lon: +studio.view.lon.toFixed(3), lat: +studio.view.lat.toFixed(3), zoom: +studio.view.zoom.toFixed(3) }, fit: undefined, bbox: undefined, year: Math.round(studio.year), mode: studio.view.globe >= 0.5 ? 'globe' : 'flat' });
              toast('Scene updated to the current view');
            },
          },
          icon('camera', 15),
          'Use current view',
        ),
      ),
    ];
  }
  return h('div', null, header(title || '(untitled)', kinds[ref.type], close), h('div', { class: 'insp-body' }, body), h('div', { class: 'insp-foot' }, del));
}
