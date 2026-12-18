import '@fontsource-variable/inter';
import './style.css';
import { Studio } from './app/studio';
import { Recorder } from './app/recorder';
import { createApi } from './app/api';
import { h } from './ui/dom';
import { topBar, breadcrumb, zoomControls, tooltip, presenterHud } from './ui/chrome';
import { timelineBar } from './ui/timeline';
import { sidebar } from './ui/sidebar';
import { inspector } from './ui/inspector';
import { toast } from './ui/dom';
import { decodeShare, listStored, currentStoredId } from './core/project';
import { EXAMPLES } from './examples';

const stage = h('main', { class: 'stage' });
const app = document.getElementById('app')!;
app.append(stage);

const studio = new Studio(stage);
const recorder = new Recorder(studio);
const api = createApi(studio, recorder);
(window as any).atlas = api;

const side = sidebar(studio, api);
app.append(topBar(studio, recorder, api), breadcrumb(studio), side, inspector(studio), timelineBar(studio), zoomControls(studio), presenterHud(studio, recorder), tooltip(studio));

// The map centers in the space the panels leave free.
studio.getInsets = () => {
  const c = studio.canvas.getBoundingClientRect();
  const rect = (sel: string) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el || getComputedStyle(el).display === 'none') return null;
    return el.getBoundingClientRect();
  };
  const top = rect('.topbar');
  const side = rect('.sidebar');
  const tl = rect('.timeline');
  return {
    top: top ? Math.max(0, top.bottom - c.top) : 0,
    left: side ? Math.max(0, side.right - c.left) : 0,
    bottom: tl ? Math.max(0, c.bottom - tl.top) : 0,
    right: 0,
  };
};
requestAnimationFrame(() => studio.resize());
window.addEventListener('resize', () => studio.resize());

// ---- Keyboard ---------------------------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  const typing = target.matches('input, textarea, select, [contenteditable]');
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    e.shiftKey ? studio.redo() : studio.undo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'y' && !typing) {
    e.preventDefault();
    studio.redo();
    return;
  }
  if (typing || mod || e.altKey) return;
  if (studio.presenting) {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
      e.preventDefault();
      studio.nextScene();
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
      e.preventDefault();
      studio.prevScene();
    } else if (e.key === 'Escape') {
      if (recorder.recording) recorder.stop();
      studio.setPresenting(false);
    } else if (e.key.toLowerCase() === 'h') document.body.classList.toggle('hide-hud');
    return;
  }
  switch (e.key) {
    case ' ':
      e.preventDefault();
      studio.togglePlay();
      break;
    case 'Escape':
      studio.back();
      break;
    case 'Enter':
      if (studio.draft) studio.finishDraft();
      break;
    case 'Delete':
    case 'Backspace':
      if (studio.item) studio.removeItem(studio.item);
      break;
    case 'v':
    case 'V':
      studio.setTool('select');
      break;
    case 'm':
    case 'M':
      studio.setTool('marker');
      break;
    case 'r':
    case 'R':
      studio.setTool('route');
      break;
    case 'a':
    case 'A':
      studio.setTool('territory');
      break;
    case 'g':
    case 'G':
      studio.setMode(studio.view.globe >= 0.5 ? 'flat' : 'globe');
      break;
    case 'p':
    case 'P':
      studio.setPresenting(true);
      break;
    case '+':
    case '=':
      studio.zoomBy(1.8);
      break;
    case '-':
      studio.zoomBy(1 / 1.8);
      break;
    case '0':
      studio.resetView();
      break;
    case 'ArrowRight':
      studio.setYear(Math.floor(studio.year) + (e.shiftKey ? 100 : 10));
      break;
    case 'ArrowLeft':
      studio.setYear(Math.floor(studio.year) - (e.shiftKey ? 100 : 10));
      break;
    case '.':
      studio.nextScene();
      break;
    case ',':
      studio.prevScene();
      break;
  }
});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && studio.presenting && !recorder.recording) studio.setPresenting(false);
});
studio.on('tool', () => {
  const hints: Record<string, string> = {
    marker: 'Click the map to place a marker.',
    route: 'Click to add points. Double-click or Enter to finish, Esc to undo a point.',
    territory: 'Click to outline an area. Double-click or Enter to finish.',
  };
  if (hints[studio.tool]) toast(hints[studio.tool], 'info', 4000);
});

// ---- Startup: shared link, ?project=url, ?example=, last session, or the first example ------------------
async function start(): Promise<void> {
  await studio.init();
  const params = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  try {
    if (hash.get('p')) {
      studio.load(await decodeShare(hash.get('p')!));
      history.replaceState(null, '', location.pathname + location.search);
      toast('Opened a shared map. Your edits are saved in this browser.');
    } else if (params.get('project')) {
      const warnings = await api.load(params.get('project')!);
      if (warnings.length) toast(`Loaded with ${warnings.length} warning(s); see the console.`, 'warn');
    } else if (params.get('example')) {
      const ex = EXAMPLES.find((x) => x.url.includes(params.get('example')!)) ?? EXAMPLES[0];
      studio.load(await (await fetch(ex.url)).json());
    } else {
      const id = currentStoredId();
      const stored = listStored().find((s) => s.id === id) ?? listStored()[0];
      if (stored) studio.load(stored.project, { id: stored.id });
      else studio.load(await (await fetch(EXAMPLES[0].url)).json());
    }
  } catch (e: any) {
    console.error(e);
    toast(`Could not open the map: ${e.message}`, 'warn', 6000);
  }
  if (params.has('present')) studio.setPresenting(true);
  document.body.classList.add('ready');
}
start();
window.addEventListener('beforeunload', () => studio.save());
