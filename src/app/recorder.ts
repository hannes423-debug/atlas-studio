/**
 * Records the map canvas to a video file in the browser (WebM, or MP4 where the browser supports it).
 */
import type { Studio } from './studio';
import { download, fileSafe } from '../core/project';

export type RecordMode = 'scenes' | 'timeline' | 'manual';

export interface RecordOptions {
  mode: RecordMode;
  /** Output width in pixels; height follows the frame's aspect ratio. */
  width: number;
  fps: number;
}

function pickMime(): { mime: string; ext: string } {
  const options = [
    { mime: 'video/mp4;codecs=avc1.640033', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  return options.find((o) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(o.mime)) ?? options[3];
}

export class Recorder {
  recording = false;
  private stopRequested = false;
  private rec: MediaRecorder | null = null;

  constructor(private studio: Studio) {}

  get supported(): boolean {
    return typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;
  }

  stop(): void {
    this.stopRequested = true;
    if (this.rec && this.rec.state !== 'inactive' && !this.automatic) this.rec.stop();
  }

  private automatic = false;

  async record(opts: RecordOptions): Promise<void> {
    if (this.recording) return;
    const s = this.studio;
    const { mime, ext } = pickMime();
    this.recording = true;
    this.stopRequested = false;
    this.automatic = opts.mode !== 'manual';
    document.body.classList.add('recording');
    s.recordScale = opts.width / s.size.w;
    s.resize();
    s.emit('record');

    const stream = s.canvas.captureStream(opts.fps);
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(opts.width * opts.width * 0.5625 * opts.fps * 0.12) });
    this.rec = rec;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const finished = new Promise<void>((res) => (rec.onstop = () => res()));
    rec.start(250);

    // A short lead-in so the first frame is not cut.
    await new Promise((r) => setTimeout(r, 400));
    if (opts.mode === 'scenes') {
      await s.playScenes(() => this.stopRequested);
      await new Promise((r) => setTimeout(r, 600));
      rec.stop();
    } else if (opts.mode === 'timeline') {
      s.setYear(s.project.timeline.start);
      await new Promise((r) => setTimeout(r, 500));
      s.play();
      await new Promise<void>((res) => {
        const tick = () => (!s.playing || this.stopRequested ? res() : setTimeout(tick, 100));
        tick();
      });
      s.pause();
      await new Promise((r) => setTimeout(r, 1500));
      rec.stop();
    }
    await finished;
    stream.getTracks().forEach((t) => t.stop());
    s.recordScale = null;
    document.body.classList.remove('recording');
    s.resize();
    this.recording = false;
    this.rec = null;
    s.emit('record');
    download(`${fileSafe(s.project.title)}.${ext}`, new Blob(chunks, { type: mime.split(';')[0] }));
  }
}
