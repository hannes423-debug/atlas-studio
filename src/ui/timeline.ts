import type { Studio } from '../app/studio';
import { h, icon } from './dom';
import { formatYear, parseYear } from '../core/time';

const SPEEDS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];

export function timelineBar(studio: Studio): HTMLElement {
  const playBtn = h('button', { class: 'icon-btn play', title: 'Play / pause (Space)', onclick: () => studio.togglePlay() });
  const yearInput = h('input', {
    class: 'year-input',
    title: 'Type a year: 1492, 27 BC, -500, AD 117',
    onchange: () => {
      const y = parseYear(yearInput.value);
      if (y != null) studio.setYear(y, { animate: 600 });
      else yearInput.value = formatYear(studio.year);
      yearInput.blur();
    },
    onkeydown: (e: KeyboardEvent) => e.key === 'Escape' && yearInput.blur(),
  });
  const range = h('input', {
    type: 'range',
    class: 'year-range',
    step: 1,
    oninput: () => {
      studio.pause();
      studio.setYear(+range.value);
    },
  });
  const ticks = h('div', { class: 'ticks' });
  const startLbl = h('button', { class: 'range-end', title: 'Timeline start — click to change' });
  const endLbl = h('button', { class: 'range-end', title: 'Timeline end — click to change' });
  const editEnd = (which: 'start' | 'end') => {
    const v = prompt(`Timeline ${which} (e.g. 753 BC, 1492):`, formatYear(studio.project.timeline[which]));
    const y = v ? parseYear(v) : null;
    if (y == null) return;
    studio.update((p) => {
      p.timeline[which] = y;
      if (p.timeline.start > p.timeline.end) [p.timeline.start, p.timeline.end] = [p.timeline.end, p.timeline.start];
    });
  };
  startLbl.onclick = () => editEnd('start');
  endLbl.onclick = () => editEnd('end');
  const speed = h('select', {
    class: 'speed',
    title: 'Playback speed, years per second',
    onchange: () => studio.update((p) => (p.behaviour.playSpeed = +speed.value)),
  });

  const el = h(
    'div',
    { class: 'timeline panel' },
    playBtn,
    yearInput,
    h('div', { class: 'track' }, startLbl, h('div', { class: 'track-inner' }, ticks, range), endLbl),
    speed,
  );

  const syncPlay = () => {
    playBtn.replaceChildren(icon(studio.playing ? 'pause' : 'play', 16));
    el.classList.toggle('is-playing', studio.playing);
  };
  const syncYear = () => {
    if (document.activeElement !== yearInput) yearInput.value = formatYear(studio.year);
    range.value = String(Math.floor(studio.year));
  };
  const syncProject = () => {
    const { start, end } = studio.project.timeline;
    range.min = String(start);
    range.max = String(end);
    startLbl.textContent = formatYear(start, { short: true });
    endLbl.textContent = formatYear(end, { short: true });
    const span = end - start || 1;
    const pos = (y: number) => `${((y - start) / span) * 100}%`;
    const items: HTMLElement[] = [];
    for (const s of studio.data.snapshots) {
      if (s.year < start || s.year > end) continue;
      items.push(h('i', { class: 'tick snap', style: { left: pos(s.year) }, title: `Historical borders: ${formatYear(s.year)}` }));
    }
    for (const e of studio.project.events) {
      if (e.year < start || e.year > end) continue;
      items.push(
        h('button', {
          class: 'tick event',
          style: { left: pos(e.year) },
          title: `${formatYear(e.year)} — ${e.title}`,
          onclick: () => {
            studio.setYear(e.year, { animate: 700 });
            studio.selectItem({ type: 'event', id: e.id });
            studio.showCaption({ title: e.title, text: e.description }, 4000);
          },
        }),
      );
    }
    studio.project.scenes.forEach((s, i) => {
      if (s.year == null || s.year < start || s.year > end) return;
      items.push(h('button', { class: 'tick scene', style: { left: pos(s.year) }, title: `Scene ${i + 1}: ${s.title ?? ''}`, onclick: () => studio.goToScene(i) }));
    });
    ticks.replaceChildren(...items);
    const cur = studio.project.behaviour.playSpeed;
    const opts = [...new Set([...SPEEDS, cur])].sort((a, b) => a - b);
    speed.replaceChildren(...opts.map((v) => h('option', { value: v, selected: v === cur }, `${v} yr/s`)));
    syncYear();
  };

  studio.on('year', syncYear);
  studio.on('frame', syncYear);
  studio.on('play', syncPlay);
  studio.on('project', syncProject);
  studio.on('data', syncProject);
  syncPlay();
  syncProject();
  return el;
}
