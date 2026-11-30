// Playback owns a live media element. Desktop draws video frames into the canvas; Pocket places the video over it.
// The same player serves the audio and video tiles and the quick view.
// Both layouts share the top: now playing, the position and the volume. Then the playlist (audio) or the frame
// (video), and the key bar at the bottom, which wraps into rows based on the available width.
// Files are downloaded with a byte counter (download.js): the current one and the next; every started download runs to
// its end. The element streams the file meanwhile, or plays the Blob once it is done.
import { C, style } from './theme.js';
import { CONTROL_GAP, CONTROL_ROW, PAD, PANE_MIN } from './metrics.js';
import { uiFont, textWidth, fitText, wrapText } from './font.js';
import { urlOf } from './catalog.js';
import { centeredY } from './layout.js';
import { box, wellFrame, keyBar, loadBar } from './widgets.js';
import { Downloads } from './download.js';
import { readTags } from './tags.js';
import { PLAYER_KEYS as K } from './texts.js';

const VOLUME_H = 14;
export const TRANSPORT_GAP = 6;
const SEEK_TRACK_H = 10;
const TOUCH_TRACK_H = 14;
const SEEK_RULER_TOP = 3;
const SEEK_CAPTION_TOP = 9;
const SEEK_CAPTION_H = 8;
// Budget for the larger line boxes and well border so both themes fit the same tracks.
const PLAYLIST_ROW_H = 18;
const PLAYLIST_HEAD_H = 18 + 1 + 2 * 2; // header, separator and frame
const NOW_PLAYING_COMPACT_H = 22;       // one body line and padding
const NOW_PLAYING_PREFERRED_H = 70;     // one title line, one format line and padding
const TAG_LIMIT = 1 << 20;        // tags are looked for in the first 1 MiB only

// A command cell has room for the widest shortcut and caption pair at this width in either theme.
const COMMAND_CELL_W = 76;

export function playerCommandRows(count, width) {
  const cols = Math.max(1, Math.floor((width + CONTROL_GAP) / (COMMAND_CELL_W + CONTROL_GAP)));
  return Math.ceil(count / cols);
}

function timeText(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec);
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export class Playback {
  #onChange;
  #listeners = new AbortController();
  #probes = new Set();
  #element;
  #dir;
  #set;
  #index;
  #tags = new Map();
  #durations = new Map();
  #wanted = new Set();
  #downloads;
  #loop = false;
  #playRequested = false;

  // kind: 'audio' or 'video'. set: the entries of that kind in one folder; dir: the folder's path.
  constructor(kind, dir, set, index, onChange) {
    this.#onChange = onChange;
    this.#dir = dir;
    this.#set = set;
    this.#element = kind === 'video' ? document.createElement('video') : new Audio();
    this.#element.preload = 'auto';
    this.#element.playsInline = true;
    this.#element.volume = 0.80;
    this.#downloads = new Downloads(() => this.#changed());
    const options = { signal: this.#listeners.signal };
    this.#element.addEventListener('loadedmetadata', () => {
      this.#durations.set(this.#path(this.#index), this.#element.duration);
      this.#onChange();
    }, options);
    for (const type of ['timeupdate', 'loadeddata', 'error']) {
      this.#element.addEventListener(type, () => this.#onChange(), options);
    }
    this.#element.addEventListener('ended', () => this.#ended(), options);
    this.#load(index, false);
  }

  // The live element is shared by the canvas renderer and the Pocket overlay.
  get element() { return this.#element; }

  get playing() { return !this.#element.paused && !this.#element.ended; }

  #path(i) { return (this.#dir ? this.#dir + '/' : '') + this.#set[i].name; }

  get address() { return this.#path(this.#index); }

  snapshot() {
    const { currentTime, volume, muted, videoWidth, videoHeight } = this.#element;
    return {
      path: this.address, position: currentTime, playing: this.playing, index: this.#index,
      dir: this.#dir, count: this.#set.length, duration: this.#duration(), volume, muted, loop: this.#loop, videoWidth, videoHeight,
    };
  }

  track(i = this.#index) {
    const path = this.#path(i);
    const d = this.#downloads.peek(path);
    return {
      entry: this.#set[i], tags: this.#tags.get(path), duration: this.#durations.get(path),
      load: d ? { state: d.state, share: d.share } : null,
    };
  }

  step(offset) { this.select(this.#index + offset); }

  select(index) { this.#load(index, this.playing); }

  // Another file of the same kind, from pmc or the workspace: the downloads stay, they are kept by path.
  open(dir, set, index) {
    this.#dir = dir;
    this.#set = set;
    this.#load(index, true);
  }

  // Starts (or, after errr, restarts) the download of the file and of the next one; a done file plays from its Blob.
  #load(index, play) {
    if (this.#listeners.signal.aborted) return;
    this.#index = (index + this.#set.length) % this.#set.length;
    const path = this.#path(this.#index);
    const d = this.#want(path);
    if (this.#index + 1 < this.#set.length) this.#want(this.#path(this.#index + 1));
    this.#playRequested = false;
    this.#element.src = d.state === 'done' ? d.href : urlOf(path);
    this.#element.load();
    if (play) this.play();
    this.#changed();
  }

  #want(path) {
    this.#wanted.add(path);
    return this.#downloads.want(path);
  }

  // A download moved: tags from the bytes so far (given up after 1 MiB), the duration of a finished file.
  #changed() {
    for (const path of this.#wanted) {
      const d = this.#downloads.peek(path);
      if (!d) continue;
      if (!this.#tags.has(path) && d.got) {
        const t = readTags(d.prefix());
        if (t) this.#tags.set(path, t);
        else if (d.got >= TAG_LIMIT || d.state === 'done') this.#tags.set(path, {});
      }
      if (d.state === 'done' && !this.#durations.has(path)) this.#probe(path, d.href);
    }
    this.#onChange();
  }

  #probe(path, href) {
    this.#durations.set(path, NaN);  // asked; --:-- until the metadata comes
    const a = new Audio();
    a.preload = 'metadata';
    const release = () => {
      a.removeEventListener('loadedmetadata', loaded);
      a.removeEventListener('error', release);
      a.removeAttribute('src');
      a.load();
      this.#probes.delete(release);
    };
    const loaded = () => {
      this.#durations.set(path, a.duration);
      release();
      this.#onChange();
    };
    this.#probes.add(release);
    a.addEventListener('loadedmetadata', loaded);
    a.addEventListener('error', release);
    a.src = href;
  }

  play() {
    if (this.#listeners.signal.aborted) return;
    this.#playRequested = true;
    const pending = this.#element.play().catch(() => {
      if (!this.#listeners.signal.aborted) this.#onChange();
    });
    this.#onChange();
    return pending;
  }

  pause() {
    this.#playRequested = false;
    this.#element.pause();
    this.#onChange();
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  stop() {
    this.#playRequested = false;
    this.#element.pause();
    this.#element.currentTime = 0;
    this.#onChange();
  }

  #ended() {
    // The element may already be paused when the queued ended event arrives.
    if (!this.#playRequested || !this.#element.ended) return;
    if (this.#index < this.#set.length - 1) this.#load(this.#index + 1, true);
    else if (this.#loop) this.#load(0, true);
    else this.#onChange();
  }

  seek(frac) {
    const d = this.#duration();
    if (Number.isFinite(d)) this.#element.currentTime = Math.max(0, Math.min(1, frac)) * d;
    this.#onChange();
  }

  seekBy(sec) {
    const t = this.#element.currentTime + sec;
    this.#element.currentTime = Math.max(0, Math.min(this.#duration() || 0, t));
    this.#onChange();
  }

  setVolume(level) {
    this.#element.volume = Math.max(0, Math.min(1, level));
    this.#element.muted = false;
    this.#onChange();
  }

  volumeBy(step) { this.setVolume(this.#element.volume + step); }

  toggleMute() { this.#element.muted = !this.#element.muted; this.#onChange(); }

  toggleLoop() { this.#loop = !this.#loop; this.#onChange(); }

  #duration() {
    const known = this.#durations.get(this.#path(this.#index));
    if (Number.isFinite(known)) return known;
    return Number.isFinite(this.#element.duration) ? this.#element.duration : NaN;
  }

  dispose() {
    this.#listeners.abort();
    this.#playRequested = false;
    this.#element.pause();
    this.#element.removeAttribute('src');
    this.#element.load();
    if (this.#element.parentNode) this.#element.remove();
    for (const release of this.#probes) release();
    this.#downloads.dispose();
  }
}

export class Player {
  #playback;

  constructor(ws, kind, dir, set, index) {
    this.ws = ws;
    this.kind = kind;
    this.#playback = new Playback(kind, dir, set, index, () => ws.requestDraw());
  }

  // The smallest tile a player fits in: its key bar across, and for a video the frame under the controls.
  get minimum() { return this.kind === 'video' ? PANE_MIN.video : PANE_MIN.player; }

  get element() { return this.#playback.element; }
  get address() { return this.#playback.address; }
  get playing() { return this.#playback.playing; }
  get entry() { return this.#playback.track().entry; }
  get index() { return this.#playback.snapshot().index; }

  snapshot() { return this.#playback.snapshot(); }
  open(dir, set, index) { this.#playback.open(dir, set, index); }
  play() { return this.#playback.play(); }
  pause() { this.#playback.pause(); }
  stop() { this.#playback.stop(); }
  toggle() { this.#playback.toggle(); }
  toggleMute() { this.#playback.toggleMute(); }
  step(offset) { this.#playback.step(offset); }

  // A playing video needs a frame at every animation frame; a playing audio only needs its clock redrawn.
  animated() { return this.playing && this.kind === 'video'; }

  // A video goes to the browser's fullscreen, showing only its frame; again, it comes back. An audio player
  // has no fullscreen: false, and the workspace maximizes the tile instead. Refusals are ignored.
  fullscreen() {
    if (this.kind !== 'video') return false;
    if (this.ws.fullVideo === this) {
      this.ws.fullVideo = null;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    } else {
      this.ws.fullVideo = this;
      document.documentElement.requestFullscreen().catch(() => { this.ws.fullVideo = null; this.ws.requestDraw(); });
    }
    this.ws.requestDraw();
    return true;
  }

  dispose() {
    if (this.ws.fullVideo === this) this.fullscreen();
    this.#playback.dispose();
  }

  // Keys of a focused player: Space plays or pauses, S stops, arrows seek and change the volume,
  // N and P go to the next and previous file, M mutes, L loops a video.
  key(e) {
    const k = e.code;
    if (k === 'Space') this.toggle();
    else if (k === 'KeyS') this.stop();
    else if (k === 'KeyN') this.step(1);
    else if (k === 'KeyP') this.step(-1);
    else if (k === 'KeyM') this.toggleMute();
    else if (k === 'KeyL' && this.kind === 'video') this.#playback.toggleLoop();
    else if (k === 'ArrowRight') this.#playback.seekBy(5);
    else if (k === 'ArrowLeft') this.#playback.seekBy(-5);
    else if (k === 'ArrowUp') this.#playback.volumeBy(0.05);
    else if (k === 'ArrowDown') this.#playback.volumeBy(-0.05);
    else return false;
    return true;
  }

  // The key bar: Space is one cell, Play while paused and Pause while playing. A click on
  // Seek or Volume steps forward or up, as Right and Up do. A video in a tile has Loop before Seek and Full last.
  cells() {
    const video = this.kind === 'video';
    const { playing, muted, loop } = this.snapshot();
    // In a quick view Shift+F belongs to pmc (it maximizes the pmc tile), so the Player gets no Full cell there.
    const tile = !this.ws.tileOf || !!this.ws.tileOf(this);
    const full = this.ws.fullVideo === this;
    return [
      { ...K.prev, codes: ['KeyP'], click: () => this.step(-1) },
      {
        ...(playing ? K.pause : K.play), accessibleLabel: undefined,
        codes: ['Space'], clickOnRelease: true, click: playing ? () => this.pause() : () => this.play()
      },
      { ...K.stop, codes: ['KeyS'], click: () => this.stop() },
      { ...K.next, codes: ['KeyN'], click: () => this.step(1) },
      { ...K.mute, pressed: muted, codes: ['KeyM'], click: () => this.toggleMute() },
      ...(video ? [{ ...K.loop, pressed: loop, codes: ['KeyL'], click: () => this.#playback.toggleLoop() }] : []),
      { ...K.seek, codes: ['ArrowRight', 'ArrowLeft'], click: () => this.#playback.seekBy(5) },
      { ...K.volume, codes: ['ArrowUp', 'ArrowDown'], click: () => this.#playback.volumeBy(0.05) },
      ...(video && tile ? [{ ...K.full, pressed: full, codes: ['KeyF'], click: () => this.fullscreen() }] : []),
    ];
  }

  nowPlaying(p, r, options) {
    return nowWell(p, this.kind, this.snapshot(), this.#playback.track(), r, options);
  }

  // Allocate selectable tracks from the available space before measuring the current track's text.
  audioLayout(height, phone = false) {
    const trackH = phone ? TOUCH_TRACK_H : SEEK_TRACK_H;
    const seekH = trackH + SEEK_RULER_TOP + SEEK_CAPTION_TOP + SEEK_CAPTION_H;
    const transportH = seekH + 2 * TRANSPORT_GAP + (phone ? 0 : VOLUME_H + TRANSPORT_GAP);
    const available = height - transportH;
    const capacity = (nowH) => Math.max(0, Math.floor((available - nowH - PLAYLIST_HEAD_H) / PLAYLIST_ROW_H));
    const { count } = this.snapshot();
    const compact = capacity(NOW_PLAYING_COMPACT_H);
    // Keep the full playlist when a compact header makes it fit.
    const rows = count <= compact ? count : Math.max(capacity(NOW_PLAYING_PREFERRED_H), Math.min(2, compact));
    return { rows, maxHeight: available - PLAYLIST_HEAD_H - rows * PLAYLIST_ROW_H };
  }

  // The Desktop transport starts with the now-playing well, followed by Position and Volume.
  // Returns the y under the volume.
  transport(p, hits, r, maxHeight) {
    const { muted, volume } = this.snapshot();
    const h = this.nowPlaying(p, r, { bar: this.kind === 'video', maxHeight });
    const end = this.seekBar(p, hits, { x: r.x + 2, y: r.y + h + TRANSPORT_GAP, w: r.w - 4 });

    const vol = { x: r.x + PAD, y: end + TRANSPORT_GAP, w: r.w - 2 * PAD - 66, h: VOLUME_H };
    const { track, trackBorder, volumeDither } = style.media;
    if (volumeDither) {
      p.dither(vol, C.inset, C.lo);
      p.bevel(vol, trackBorder, false);
    } else box(p, vol, false, track, trackBorder);
    const level = Math.round((vol.w - 4) * (muted ? 0 : volume));
    p.fill(vol.x + 2, vol.y + 4, level, 6, C.sel);
    p.text(uiFont(), vol.x + vol.w + 6, vol.y + style.fieldTextTop, `Vol. ${Math.round(volume * 100)}%`, C.text);
    const setVolume = (level) => this.#playback.setVolume(level);
    const volumeAt = (x) => setVolume((x - vol.x) / vol.w);
    hits.add(vol, {
      press: (x) => { volumeAt(x); return volumeAt; },
      accessible: {
        id: 'volume', label: 'Volume', range: {
          max: 100, step: 1, value: Math.round(volume * 100), text: Math.round(volume * 100) + '%',
          set: (value) => setVolume(value / 100),
        }
      },
    });
    return vol.y + vol.h;
  }

  // The position, from y = r.y across r.w: a sunken slider, a scale of ticks under it, and the caption with the times.
  // `big` (a finger): a track of 14 px, a knob of 6x18 and a press band of 18 px. Its knob reaches 2 px above r.y.
  // Returns the y under the caption. The tile and the fullscreen panel share it.
  seekBar(p, hits, r, big = false) {
    const { duration, position } = this.snapshot();
    const th = big ? TOUCH_TRACK_H : SEEK_TRACK_H;
    const seek = { x: r.x, y: r.y, w: r.w, h: th };
    const frac = duration ? position / duration : 0;
    const track = wellFrame(p, seek, style.media.track, style.media.trackBorder);
    p.fill(track.x, track.y, Math.round(track.w * frac), track.h, C.sel);
    const kx = seek.x + Math.round((seek.w - 2) * frac);
    box(p, big ? { x: kx - 3, y: seek.y - 2, w: 6, h: 18 } : { x: kx - 2, y: seek.y - 2, w: 4, h: 14 }, true, C.btn);
    const go = (x) => this.#playback.seek((x - seek.x) / seek.w);
    hits.add(big ? { x: seek.x, y: seek.y - 2, w: seek.w, h: 18 } : seek, {
      press: (x) => { go(x); return go; },
      accessible: {
        id: 'position', label: 'Position', range: {
          max: Math.ceil(duration || 0), step: 1, value: Math.round(position),
          text: timeText(position) + ' of ' + timeText(duration),
          set: (value) => this.#playback.seek(value / duration),
        }
      },
    });
    const ruler = { x: seek.x, y: seek.y + th + SEEK_RULER_TOP, w: seek.w, h: 8 };
    for (let x = 0; x < ruler.w; x += 6) p.fill(ruler.x + x, ruler.y + (x % 30 ? 4 : 0), 1, x % 30 ? 4 : 8, C.dim);
    const caption = { x: seek.x, y: ruler.y + SEEK_CAPTION_TOP, w: seek.w, h: SEEK_CAPTION_H };
    const font = uiFont();
    p.text(font, caption.x, caption.y, timeText(position), C.text);
    p.text(font, caption.x + Math.floor((caption.w - textWidth(font, 'Position')) / 2), caption.y, 'Position', C.dim);
    const dur = timeText(duration);
    p.text(font, caption.x + caption.w - textWidth(font, dur), caption.y, dur, C.text);
    return caption.y + caption.h;
  }

  // The command rows sit at the bottom of r. Return the y above them where the layout above ends.
  keys(p, hits, r) {
    const cells = this.cells();
    const h = playerCommandRows(cells.length, r.w) * CONTROL_ROW - CONTROL_GAP;
    const bar = { x: r.x, y: r.y + r.h - h, w: r.w, h };
    keyBar(p, hits, bar, cells, this.ws.drawHeld, true);
    return bar.y - PAD;
  }

  // Audio layout: the transport, then the playlist of the folder, then the key bar.
  drawAudio(p, r, hits) {
    const bottom = this.keys(p, hits, r);
    const { rows, maxHeight } = this.audioLayout(bottom - r.y);
    const y = this.transport(p, hits, r, maxHeight) + TRANSPORT_GAP;
    this.playlist(p, hits, { x: r.x, y, w: r.w, h: Math.max(0, bottom - y) }, rows);
  }

  // A row: its number, `Artist - Title` once its download is under way, its load bar, its length.
  playlist(p, hits, r, rows) {
    const { wellBorder, currentRow, currentInk, fullWidthHighlight } = style.media;
    const font = uiFont();
    r = wellFrame(p, r, C.cb, wellBorder);
    const lenX = r.x + r.w - 40;
    const barX = lenX - 6 - style.load.width;
    const { height: rowH, top: rowTop } = font.lines.listRow;
    const { height: headH, top: headTop } = font.lines.listHeader;
    p.fill(r.x, r.y, r.w, headH, C.csurf);
    const hy = r.y + headTop;
    const { index, dir } = this.snapshot();
    p.text(font, r.x + 3, hy, fitText(font, `Playlist: ${folderName(dir)}`, lenX - 6 - (r.x + 3)), C.bright);
    p.text(font, lenX, hy, 'Len.', C.bright);
    for (let i = 0; i < rows; i++) {
      const row = { x: r.x, y: r.y + headH + 1 + i * rowH, w: r.w - 14, h: rowH };
      const { entry, tags, load, duration } = this.#playback.track(i);
      const current = i === index;
      const ink = current ? currentInk : null;
      if (current) p.fill(row.x, row.y, fullWidthHighlight ? r.w : row.w, row.h, currentRow);
      const y = row.y + rowTop;
      p.text(font, r.x + 3, y, current ? '>' : String(i + 1), ink ?? (current ? C.green : C.cov));
      const name = load && load.state !== 'errr' ? rowOf(entry.name, tags) : entry.name;
      p.text(font, r.x + 14, y, fitText(font, name, barX - 4 - (r.x + 14)), ink ?? C.ct);
      loadBar(p, barX, centeredY(row, style.load.height), load);
      p.text(font, lenX, y, timeText(duration), ink ?? C.cs);
      hits.add(row, {
        click: () => this.#playback.select(i),
        accessible: { id: 'track:' + dir + '/' + entry.name, label: name, current },
      });
    }
  }

  // Video layout: the transport, then the frame down to the key bar. The frame always fits; no view buttons.
  drawVideo(p, r, hits) {
    const bottom = this.keys(p, hits, r);
    const end = this.transport(p, hits, r);
    const frame = { x: r.x + PAD, y: end + 6, w: r.w - 2 * PAD, h: Math.max(0, bottom - (end + 6)) };
    this.frameRect = frame;     // a double click on it toggles the fullscreen (Workspace.doubleClick)
    this.drawFrame(p, wellFrame(p, frame, C.crust, style.media.wellBorder));
  }

  // The frame is drawn from the element, always fitted into the frame.
  drawFrame(p, frame) {
    const v = this.element;
    if (frame.w <= 0 || frame.h <= 0) return;
    if (!v.videoWidth) {
      const font = uiFont();
      const t = 'video frame';
      p.text(font, frame.x + Math.floor((frame.w - textWidth(font, t)) / 2),
        frame.y + Math.floor((frame.h - font.rows) / 2), t, style.media.videoLabel);
      return;
    }
    const sx = frame.w / v.videoWidth, sy = frame.h / v.videoHeight;
    const w = sx <= sy ? frame.w : Math.min(frame.w, Math.round(v.videoWidth * sy));
    const h = sy <= sx ? frame.h : Math.min(frame.h, Math.round(v.videoHeight * sx));
    p.clip(frame);
    p.image(v, frame.x + Math.floor((frame.w - w) / 2), frame.y + Math.floor((frame.h - h) / 2), w, h);
    p.unclip();
  }

  // Draws the player in a rectangle; the audio and video layouts differ below the transport.
  draw(p, r, hits) {
    if (this.kind === 'video') this.drawVideo(p, r, hits);
    else this.drawAudio(p, r, hits);
  }
}

// The folder's name only (the last part of its path); the root is `/`.
const folderName = (dir) => (dir ? dir.split('/').pop() : '/');

// The format line: whole when it fits, else two lines (type and length; folder, number, size). `phone`: each line is
// wrapped by words; otherwise cut.
function metaLines(kind, state, name, font, tw, phone, compact = false) {
  const { dir, index, count, duration, videoWidth, videoHeight } = state;
  const size = videoWidth ? `${videoWidth}x${videoHeight}` : '-';
  const a = `${name.split('.').pop().toUpperCase()} | ${timeText(duration)}`;
  const b = `${folderName(dir)} | ${index + 1} of ${count}${kind === 'video' ? ` | ${size}` : ''}`;
  const whole = `${a} | ${b}`;
  if (compact) return [fitText(font, whole, tw)];
  if (textWidth(font, whole) <= tw) return [whole];
  return [a, b].flatMap((s) => (phone ? wrapText(font, s, tw) : [fitText(font, s, tw)]));
}

// The now-playing well from r.y, across r.w: the title (2x), the artist line and the format line, no clock. Its height
// follows its lines and is returned. `phone`: the lines wrap by words instead of being cut. `bar`: the load bar of the
// current file stands at the right end of the format line.
function nowWell(p, kind, state, { entry, tags, load }, r, { phone = false, bar = false, maxHeight = Infinity } = {}) {
  const head = headerOf(entry.name, tags);
  const font = uiFont();
  const tx = r.x + 8;
  const tw = r.w - 16;
  const title = phone ? wrapText(font, head.name, tw, 2) : [fitText(font, head.name, tw, 2)];
  const art = !head.art ? [] : phone ? wrapText(font, head.art, tw) : [fitText(font, head.art, tw)];
  const meta = metaLines(kind, state, entry.name, font, bar ? tw - style.load.width - 6 : tw, phone);
  const { height: lineH, top: lineTop } = font.lines.body;
  const { height: titleLine, top: titleTop } = font.lines.heading;
  const artY = 10 + title.length * titleLine;
  const metaY = art.length ? artY + art.length * lineH : artY + 2;
  const h = metaY + meta.length * lineH + 4;
  if (h > maxHeight) {
    const showMeta = 2 * lineH + 4 <= maxHeight;
    const compactHeight = (showMeta ? 2 : 1) * lineH + 4;
    const y = r.y + 2 + lineTop;
    const name = head.art ? head.name + ' | ' + head.art : head.name;
    wellFrame(p, { ...r, h: compactHeight }, C.cb, style.media.wellBorder);
    p.text(font, tx, y, fitText(font, name, tw), C.ct);
    if (showMeta) p.text(font, tx, y + lineH, metaLines(kind, state, entry.name, font, tw, false, true)[0], C.cs);
    return compactHeight;
  }
  wellFrame(p, { ...r, h }, C.cb, style.media.wellBorder);
  title.forEach((s, i) => p.text(font, tx, r.y + 10 + titleTop + i * titleLine, s, C.ct, 2));
  art.forEach((s, i) => p.text(font, tx, r.y + artY + lineTop + i * lineH, s, phone ? C.cs : C.ct));
  meta.forEach((s, i) => p.text(font, tx, r.y + metaY + lineTop + i * lineH, s, C.cs));
  if (bar) {
    const row = { y: r.y + metaY + (meta.length - 1) * lineH, h: lineH };
    const { width, height, segmentCount } = style.load;
    const y = segmentCount ? centeredY(row, height) : row.y + lineTop - 2;
    loadBar(p, r.x + r.w - 8 - width, y, load);
  }
  return h;
}

// The header: with tags, the title large and "Artist - Album (Year)" under it, missing parts left out; without tags,
// the file name without its extension large and no second line.
export function headerOf(fileName, tags) {
  const t = tags || {};
  const art = ([t.artist, t.album].filter(Boolean).join(' - ') + (t.year ? ' (' + t.year + ')' : '')).trim();
  return { name: t.title || fileName.replace(/\.[^.]+$/, ''), art };
}

// A playlist row: "Artist - Title", the title alone without an artist, the file name without tags.
export function rowOf(fileName, tags) {
  return tags && tags.title ? (tags.artist ? tags.artist + ' - ' : '') + tags.title : fileName;
}
