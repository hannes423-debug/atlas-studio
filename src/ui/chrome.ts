import type { Studio, Tool } from '../app/studio';
import type { Recorder, RecordMode } from '../app/recorder';
import type { AtlasApi } from '../app/api';
import { h, icon, modal, toast, field, segmented } from './dom';
import { download, fileSafe } from '../core/project';
import { formatYear } from '../core/time';

export function topBar(studio: Studio, recorder: Recorder, api: AtlasApi): HTMLElement {
  const title = h('input', {
    class: 'title-input',
    title: 'Project title',
    onchange: () => studio.update((p) => (p.title = title.value || 'Untitled map'), { source: 'title' }),
    onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && title.blur(),
  });
  const tools: { tool: Tool; icon: any; label: string; key: string }[] = [
    { tool: 'select', icon: 'cursor', label: 'Select', key: 'V' },
    { tool: 'marker', icon: 'pin', label: 'Marker', key: 'M' },
    { tool: 'route', icon: 'route', label: 'Route', key: 'R' },
    { tool: 'territory', icon: 'area', label: 'Area', key: 'A' },
  ];
  const toolBtns = tools.map((t) =>
    h('button', { class: 'tool-btn', title: `${t.label} (${t.key})`, onclick: () => studio.setTool(t.tool), 'data-tool': t.tool }, icon(t.icon), h('span', null, t.label)),
  );
  const modeBtn = h('div', { class: 'mode-switch' });
  const undo = h('button', { class: 'icon-btn', title: 'Undo (Ctrl+Z)', onclick: () => studio.undo() }, icon('undo'));
  const redo = h('button', { class: 'icon-btn', title: 'Redo (Ctrl+Shift+Z)', onclick: () => studio.redo() }, icon('redo'));

  const el = h(
    'header',
    { class: 'topbar panel' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, icon('globe', 18)), title),
    h('div', { class: 'tools' }, toolBtns),
    h(
      'div',
      { class: 'actions' },
      modeBtn,
      h('span', { class: 'sep' }),
      undo,
      redo,
      h('button', { class: 'icon-btn', title: 'Share link', onclick: () => share(api) }, icon('share')),
      h('button', { class: 'btn', title: 'Export image, video or project', onclick: () => exportDialog(studio, recorder, api) }, icon('download', 16), 'Export'),
      h('button', { class: 'btn primary', title: 'Present (P) — arrow keys step through scenes', onclick: () => studio.setPresenting(true) }, icon('present', 16), 'Present'),
    ),
  );

  const sync = () => {
    if (document.activeElement !== title) title.value = studio.project.title;
    for (const b of toolBtns) b.classList.toggle('on', b.dataset.tool === studio.tool);
    const globe = studio.view.globe >= 0.5;
    modeBtn.replaceChildren(
      segmented(
        [
          { value: 'globe', label: 'Globe' },
          { value: 'flat', label: 'Map' },
        ],
        globe ? 'globe' : 'flat',
        (v) => studio.setMode(v),
      ),
    );
    undo.disabled = !studio.canUndo;
    redo.disabled = !studio.canRedo;
  };
  studio.on('project', sync);
  studio.on('tool', sync);
  let lastGlobe = true;
  studio.on('view', () => {
    const g = studio.view.globe >= 0.5;
    if (g !== lastGlobe) {
      lastGlobe = g;
      sync();
    }
  });
  sync();
  return el;
}

async function share(api: AtlasApi): Promise<void> {
  const url = await api.shareLink();
  const input = h('input', { class: 'mono', value: url, readOnly: true, onclick: () => input.select() });
  modal(
    'Share link',
    h(
      'div',
      null,
      h('p', { class: 'muted' }, 'The whole project is packed into this link. Nothing is uploaded; anyone with the link opens their own copy.'),
      input,
      url.length > 8000 ? h('p', { class: 'warn' }, `This link is long (${Math.round(url.length / 1000)}k characters). For big projects, export the JSON file instead.`) : null,
    ),
    [
      {
        label: 'Copy link',
        primary: true,
        onclick: () => {
          navigator.clipboard.writeText(url).then(() => toast('Link copied'));
        },
      },
    ],
  );
}

function exportDialog(studio: Studio, recorder: Recorder, api: AtlasApi): void {
  let pngWidth = 3840;
  let vidMode: RecordMode = studio.project.scenes.length ? 'scenes' : 'timeline';
  let vidWidth = 1920;
  let fps = 30;
  const { w, h: hh } = studio.size;
  const dims = (width: number) => `${width} × ${Math.round((width * hh) / w)} px`;
  const pngDims = h('span', { class: 'muted' }, dims(pngWidth));
  const vidDims = h('span', { class: 'muted' }, dims(vidWidth));

  const body = h(
    'div',
    { class: 'export' },
    h(
      'section',
      null,
      h('h3', null, icon('image', 16), 'Image'),
      h('p', { class: 'muted' }, 'A still of exactly what is on the map now, including the year and caption.'),
      h(
        'div',
        { class: 'row' },
        segmented(
          [
            { value: '1920', label: 'HD' },
            { value: '3840', label: '4K' },
            { value: '7680', label: '8K' },
          ],
          String(pngWidth),
          (v) => {
            pngWidth = +v;
            pngDims.textContent = dims(pngWidth);
          },
        ),
        pngDims,
        h('button', { class: 'btn primary', onclick: () => api.exportPNG(pngWidth).then(() => toast('Image saved')) }, 'Save PNG'),
      ),
    ),
    h(
      'section',
      null,
      h('h3', null, icon('film', 16), 'Video'),
      h('p', { class: 'muted' }, 'Records the map as it plays. Set the frame shape (16:9, 9:16…) in Style first. Keep this tab visible while recording.'),
      field(
        'What to record',
        segmented(
          [
            { value: 'scenes', label: `Scenes (${studio.project.scenes.length})` },
            { value: 'timeline', label: 'Timeline' },
            { value: 'manual', label: 'Manual' },
          ],
          vidMode,
          (v) => (vidMode = v),
        ),
        'Manual records until you press Stop, while you drive the map yourself.',
      ),
      h(
        'div',
        { class: 'row' },
        segmented(
          [
            { value: '1280', label: '720p' },
            { value: '1920', label: '1080p' },
            { value: '3840', label: '4K' },
          ],
          String(vidWidth),
          (v) => {
            vidWidth = +v;
            vidDims.textContent = dims(vidWidth);
          },
        ),
        segmented(
          [
            { value: '30', label: '30 fps' },
            { value: '60', label: '60 fps' },
          ],
          String(fps),
          (v) => (fps = +v),
        ),
        vidDims,
      ),
      h(
        'button',
        {
          class: 'btn primary',
          disabled: !recorder.supported,
          onclick: () => {
            close();
            if (vidMode === 'scenes' && !studio.project.scenes.length) {
              toast('Add scenes first (Scenes tab), or record the timeline.', 'warn');
              return;
            }
            recorder.record({ mode: vidMode, width: vidWidth, fps }).catch((e) => toast(`Recording failed: ${e.message}`, 'warn'));
          },
        },
        icon('record', 14),
        'Start recording',
      ),
      !recorder.supported ? h('p', { class: 'warn' }, 'This browser cannot record canvas video.') : null,
    ),
    h(
      'section',
      null,
      h('h3', null, icon('folder', 16), 'Project file'),
      h('p', { class: 'muted' }, 'The project as JSON: open it again later, share it, or give it to an AI to extend.'),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn', onclick: () => api.exportJSON() }, 'Save JSON'),
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              studio.save();
              navigator.clipboard.writeText(JSON.stringify(studio.project, null, 2)).then(() => toast('Project JSON copied'));
            },
          },
          icon('copy', 15),
          'Copy JSON',
        ),
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              const data = studio.project.scenes.map((s, i) => `${i + 1}. ${s.title ?? ''}${s.year != null ? ` (${formatYear(s.year)})` : ''}\n${s.caption ?? ''}`).join('\n\n');
              download(`${fileSafe(studio.project.title)}-script.txt`, data, 'text/plain');
            },
          },
          'Scene script (.txt)',
        ),
      ),
    ),
  );
  const close = modal('Export', body);
}

/** Breadcrumb under the top bar: World › Italy › Lazio. */
export function breadcrumb(studio: Studio): HTMLElement {
  const el = h('nav', { class: 'crumbs' });
  const sync = () => {
    const parts: HTMLElement[] = [h('button', { onclick: () => { studio.select(null); studio.resetView(); } }, 'World')];
    const sel = studio.selection;
    if (sel) {
      if (sel.kind === 'province' && studio.focusCountry) {
        const c = studio.data.country(studio.focusCountry);
        if (c) parts.push(h('button', { onclick: () => studio.select(c) }, c.name));
      }
      parts.push(h('button', { class: 'current', onclick: () => studio.fitTo(sel) }, sel.name));
    }
    el.replaceChildren(...parts.flatMap((p, i) => (i ? [h('span', { class: 'sep' }, icon('chevron', 12)), p] : [p])));
    el.classList.toggle('visible', !!sel);
  };
  studio.on('select', sync);
  sync();
  return el;
}

export function zoomControls(studio: Studio): HTMLElement {
  return h(
    'div',
    { class: 'zoom panel' },
    h('button', { class: 'icon-btn', title: 'Zoom in (+)', onclick: () => studio.zoomBy(1.8) }, icon('plus')),
    h('button', { class: 'icon-btn', title: 'Zoom out (−)', onclick: () => studio.zoomBy(1 / 1.8) }, icon('minus')),
    h('button', { class: 'icon-btn', title: 'Whole world (0)', onclick: () => studio.resetView() }, icon('home')),
  );
}

export function tooltip(studio: Studio): HTMLElement {
  const el = h('div', { class: 'tooltip' });
  const hide = () => el.classList.remove('show');
  studio.on('select', hide);
  studio.on('view', hide);
  studio.on('hover', (d) => {
    if (!d || studio.presenting || (!d.region && !d.item) || !studio.project.behaviour.hoverInfo) {
      el.classList.remove('show');
      return;
    }
    let title = '';
    let sub = '';
    if (d.item) {
      const it: any = studio.findItem(d.item);
      title = it?.name ?? it?.title ?? '';
      sub = d.item.type === 'marker' ? 'Marker' : d.item.type === 'route' ? 'Route' : 'Territory';
    } else if (d.region) {
      const r = d.region;
      title = r.name;
      sub =
        r.kind === 'country'
          ? r.props.subregion ?? ''
          : r.kind === 'province'
            ? r.props.kind ?? 'Province'
            : r.kind === 'polity'
              ? r.props.subjectTo && r.props.subjectTo !== r.name
                ? `Under ${r.props.subjectTo}`
                : `Borders c. ${formatYear(studio.data.snapshotFor(studio.year)?.year ?? studio.year)}`
              : 'Territory';
    }
    if (!title) {
      el.classList.remove('show');
      return;
    }
    el.replaceChildren(h('strong', null, title), sub ? h('span', null, sub) : '');
    el.style.transform = `translate(${d.x + 14}px, ${d.y + 14}px)`;
    el.classList.add('show');
  });
  return el;
}

/** Small overlay shown while presenting or recording. */
export function presenterHud(studio: Studio, recorder: Recorder): HTMLElement {
  const counter = h('span');
  const stopRec = h('button', { class: 'btn danger', onclick: () => recorder.stop() }, icon('record', 12), 'Stop recording');
  const el = h(
    'div',
    { class: 'hud' },
    h('button', { class: 'icon-btn', title: 'Previous (←)', onclick: () => studio.prevScene() }, icon('up', 16)),
    counter,
    h('button', { class: 'icon-btn', title: 'Next (→)', onclick: () => studio.nextScene() }, icon('down', 16)),
    h('button', { class: 'icon-btn', title: 'Exit (Esc)', onclick: () => studio.setPresenting(false) }, icon('close', 16)),
    stopRec,
  );
  const sync = () => {
    const n = studio.project.scenes.length;
    counter.textContent = n ? `${Math.max(0, studio.sceneIndex) + 1} / ${n}` : 'No scenes';
    stopRec.style.display = recorder.recording ? '' : 'none';
    el.classList.toggle('rec', recorder.recording);
  };
  studio.on('scene', sync);
  studio.on('present', sync);
  studio.on('record', sync);
  studio.on('project', sync);
  sync();
  return el;
}
