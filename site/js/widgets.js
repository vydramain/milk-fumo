// Widgets of the immediate-mode UI. A widget draws itself and, in the same call, registers its rectangle
// with the frame's hit list. A click is checked against the list from the top down.
import { C, style } from './theme.js';
import { RV, VGA, uiFont, charAdvance, textWidth, fitText } from './font.js';
import { T, ERRORS } from './texts.js';
import { CONTROL_GAP, CONTROL_H, CONTROL_ROW, FIELD_TEXT_INSET, TITLE_H } from './metrics.js';
import { centeredY, inside, rowCell, splitRight } from './layout.js';
import { intersectRects, rasterRect, view } from './view.js';

// The hits of one frame. A later hit is on top of an earlier one, so a widget is added after its container.
export class Hits {
  constructor() { this.list = []; this.clips = []; this.scope = ''; }

  // Like the canvas clip stack, each clip is restricted by all clips already in effect.
  clip(r) {
    const parent = this.clips.at(-1);
    this.clips.push(parent ? intersectRects(parent, r) : r);
  }
  unclip() { this.clips.pop(); }

  // on: { click(x, y), clickOnRelease, drawPressed(p), wheel(dy), press(x, y) -> { move, up } | move | undefined }
  add(r, on, contains) {
    const c = this.clips.at(-1);
    if (c) {
      const { x, y, w, h } = intersectRects(r, c);
      // Match the canvas clip's device edges while keeping the hit in layout units.
      const scale = view.ui;
      const [left, top, width, height] = rasterRect(x, y, w, h, scale);
      const snappedX = left / scale, snappedY = top / scale;
      r = { x: snappedX, y: snappedY, w: (left + width) / scale - snappedX, h: (top + height) / scale - snappedY };
    }
    if (r.w <= 0 || r.h <= 0) return;
    const hit = { r, on, contains };
    if (on.accessible) {
      const { id, group, fallback } = on.accessible;
      hit.accessible = {
        ...on.accessible,
        id: group === undefined ? this.scope + ':' + id : id,
        fallback: fallback && this.scope + ':' + fallback,
      };
    }
    this.list.push(hit);
  }

  // The topmost hit under a point, optionally requiring the handler `key`.
  find(x, y, key, testBounds = (h) => inside(h.r, x, y)) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const h = this.list[i];
      if (key !== undefined && !h.on[key]) continue;
      if (testBounds(h) && (!h.contains || h.contains(x, y))) return h;
    }
    return null;
  }

  at(x, y, testBounds) { return this.find(x, y, undefined, testBounds); }
}

export function drawPressedHit(p, hit) {
  if (hit.on.drawPressed) {
    p.clip(hit.r);
    hit.on.drawPressed(p);
    p.unclip();
  } else p.bevel(hit.r, 2, false);
}

// A raised or sunken box with a bevel `width` px wide: 1 px for small boxes, 2 px for buttons and fields.
export function box(p, r, raised, color = C.btn, width = 1) {
  p.fill(r.x, r.y, r.w, r.h, color);
  p.bevel(r, width, raised);
}

// Titlebar.vue and bayerMatrix.ts in win-55-ui beta-0.8.0 use a 45° gradient of 2 px blocks.
const TITLE_BAYER = [
  [0, 48, 12, 60, 3, 51, 15, 63],
  [32, 16, 44, 28, 35, 19, 47, 31],
  [8, 56, 4, 52, 11, 59, 7, 55],
  [40, 24, 36, 20, 43, 27, 39, 23],
  [2, 50, 14, 62, 1, 49, 13, 61],
  [34, 18, 46, 30, 33, 17, 45, 29],
  [10, 58, 6, 54, 9, 57, 5, 53],
  [42, 26, 38, 22, 41, 25, 37, 21],
];

export function titleBackdrop(p, r) {
  const { gradient } = style.title;
  if (!gradient) {
    p.dither(r, C.win, C.lo);
    return;
  }
  const cols = Math.ceil(r.w / 2);
  const span = Math.max(1, Math.floor(r.w / 2) + Math.floor(r.h / 2) - 6);
  const height = Math.max(0, r.h - 2);
  p.fill(r.x, r.y, r.w, height, gradient.start);
  for (let y = 0; 2 * y < height; y++) {
    for (let x = 0; x < cols; x++) {
      if ((x + y) / span > (TITLE_BAYER[y % 8][x % 8] + 0.5) / 64) {
        p.fill(r.x + 2 * x, r.y + 2 * y, Math.min(2, r.w - 2 * x), Math.min(2, height - 2 * y), gradient.end);
      }
    }
  }
  p.fill(r.x, r.y + height, r.w, r.h - height, C.lo);
}

// The title label can have a plate and a text shadow.
export function titleLabel(p, r, title, left, width) {
  const font = uiFont();
  const label = fitText(font, title, width);
  const x = r.x + left;
  const y = centeredY(r, font.rows);
  const { ink, plate, shadow, bold, clip } = style.title.label;
  if (clip) p.clip(r);
  if (plate) {
    const { fill, padding } = plate;
    p.fill(x - padding, r.y, textWidth(font, label) + 2 * padding, r.h, fill);
  }
  if (label) {
    if (shadow) p.text(font, x + 1, y + 1, label, shadow, 1, bold);
    p.text(font, x, y, label, ink, 1, bold);
  }
  if (clip) p.unclip();
}

export function tabWidth(font, label) {
  return textWidth(font, label) + 18;
}

// A tab's visible shape. Slanted tabs return the left edge of each row for callers that need the contour.
export function tileTab(p, r, title, active, pressed = false) {
  const { shape, border } = style.tab;
  if (shape === 'rectangular') {
    const tab = { ...r, w: r.w + 2 };
    if (tab.w < 2) return;
    p.fill(tab.x, tab.y, tab.w, tab.h, active ? C.sel : C.btn);
    if (border) p.bevel(tab, border, !pressed);
    const font = uiFont();
    const label = fitText(font, title, tab.w - 8);
    const offset = pressed ? 1 : 0;
    p.text(font, tab.x + 4 + offset, tab.y + Math.floor((tab.h - font.rows) / 2) + offset, label, active ? C.hi : C.text);
    return;
  }

  const { x, y, w, h } = r;
  const rows = p.slant(x, y, w, h, 6, pressed ? C.inset : active ? C.sel : C.win);
  if (pressed) {
    rows.forEach((rx, i) => {
      p.fill(rx, y + i, 1, 1, C.lo);
      p.fill(rx + w - 1, y + i, 1, 1, C.lo);
    });
    p.fill(rows[0], y, w, 1, C.lo);
  } else if (!active) {
    rows.forEach((rx, i) => {
      p.fill(rx + w - 1, y + i, 1, 1, C.lo);
      p.fill(rx + w, y + i, 2, 1, C.hi);
    });
  }
  const label = fitText(RV, title, w - 18);
  p.text(RV, x + (pressed ? 10 : 9), y + (pressed ? 4 : 3), label, active ? C.dark : C.text);
  return rows;
}

// The panel frame: a 1 px dark line on the top and left, a light line inside it, and a light
// shadow outside on the right and bottom. Returns the inside, which is 1 px border and 4 px padding in.
export function panelFrame(p, r) {
  const { cornerShadow } = style.panel;
  if (cornerShadow) {
    p.fill(r.x, r.y, r.w, r.h, C.win);
    p.edge(r, 1, C.win, cornerShadow);
    p.edge({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }, 1, C.hi, C.lo);
  } else {
    p.fill(r.x, r.y, r.w, 1, C.lo);
    p.fill(r.x, r.y, 1, r.h, C.lo);
    p.fill(r.x + 1, r.y + 1, r.w - 2, 1, C.hi);
    p.fill(r.x + 1, r.y + 1, 1, r.h - 2, C.hi);
    p.fill(r.x + r.w, r.y + 1, 1, r.h, C.hi);
    p.fill(r.x + 1, r.y + r.h, r.w, 1, C.hi);
  }
  return { x: r.x + 5, y: r.y + 5, w: r.w - 10, h: r.h - 10 };
}

// A sunken well with a 2 px frame by default. Returns the inside.
export function wellFrame(p, r, color = C.inset, width = 2) {
  p.fill(r.x, r.y, r.w, r.h, color);
  if (width) p.bevel(r, width, false);
  return { x: r.x + width, y: r.y + width, w: r.w - 2 * width, h: r.h - 2 * width };
}

// Text centered in a rectangle: x and y of the text.
export function centerText(font, r, s, scale = 1) {
  return {
    x: r.x + Math.floor((r.w - textWidth(font, s, scale)) / 2),
    y: centeredY(r, font.rows * scale),
  };
}

// A button: `pressed` is the toggle state, or undefined for a momentary command.
export function button(p, hits, r, label, { color = C.text, click, id = label, pressed, accessibleLabel = label } = {}) {
  const accessible = { id, label: accessibleLabel, pressed };
  const { pressedFill, pressOffset, trimLabel, redrawPressed } = style.button;
  const font = uiFont();
  if (trimLabel) label = fitText(font, label, r.w - 6);
  const at = centerText(font, r, label);
  const draw = (q, down) => {
    box(q, r, !down, down ? pressedFill ?? C.btn : C.btn, 2);
    const offset = down ? pressOffset : 0;
    q.text(font, at.x + offset, at.y + offset, label, down ? C.bright : color);
  };
  draw(p, pressed);
  if (click) hits.add(r, { click, accessible, drawPressed: redrawPressed ? (q) => draw(q, true) : undefined });
}

// Pocket's catalog launcher uses the same touch target with either face.
export function catalogLauncher(p, hits, r, hitRect, label, { active, opened, click, accessible }) {
  const { launcherKeycap } = style.catalog;
  const drawButton = (q, pressed) => button(q, hits, r, label, { pressed });
  if (launcherKeycap) {
    box(p, r, !active, active ? C.inset : C.btn, 1);
    p.fill(r.x + 3, r.y + 2, textWidth(RV, label) + 6, 10, C.dark);
    p.text(RV, r.x + 6, r.y + 3, label, active ? C.dim : opened ? C.bright : C.sel);
  } else drawButton(p, active);
  if (click) hits.add(hitRect, {
    click,
    accessible,
    drawPressed: launcherKeycap ? (q) => q.bevel(r, 2, false) : (q) => drawButton(q, true),
  });
}

// A row of Desktop commands, with enough width for each caption and shortcut where space permits.
export function commandBar(p, hits, row, cells) {
  const font = uiFont();
  const padding = 8;
  const keyPadding = 6;
  const gap = textWidth(font, ' ');
  const widths = cells.map(({ key, label }) =>
    padding + (key ? textWidth(font, key) + keyPadding + gap : 0) + textWidth(font, label));
  const spare = row.w - widths.reduce((sum, width) => sum + width, 0);
  const fit = spare >= CONTROL_GAP * (cells.length - 1);
  const space = fit ? { ...row, w: spare } : row;
  let used = 0;
  cells.forEach(({ key, label, down, click, accessible }, index) => {
    const r = rowCell(space, cells.length, index);
    if (fit) {
      r.x += used;
      r.w += widths[index];
      used += widths[index];
    }
    const y = centeredY(r, font.rows);
    const shortcut = fitText(font, key, r.w - padding - keyPadding - gap);
    const keyWidth = shortcut ? textWidth(font, shortcut) + keyPadding : 0;
    const labelOffset = keyWidth ? keyWidth + gap : 0;
    const caption = fitText(font, label, r.w - padding - labelOffset);
    const x = r.x + padding / 2;
    const keyHeight = Math.min(r.h - 2 * style.controlBorder, font.rows + 2);
    const draw = (q, down) => {
      box(q, r, !down, down ? style.button.pressedFill ?? C.win : C.win, style.controlBorder);
      if (shortcut) {
        q.fill(x, centeredY(r, keyHeight), keyWidth, keyHeight, C.keycap);
        q.text(font, x + keyPadding / 2, y, shortcut, C.bright);
      }
      if (caption) q.text(font, x + labelOffset, y, caption, C.text);
    };
    draw(p, down);
    hits.add(r, { click, accessible, rasterBounds: true, drawPressed: (q) => draw(q, true) });
  });
}

// A scroll bar at the right of a rectangle: arrows at both ends, a dithered track, a thumb.
// Returns the width it takes. `top` is the first visible item, `view` the number of visible items.
export function scrollbar(p, hits, r, { top, view, total, onTop }) {
  const w = 14;
  const x = r.x + r.w - w;
  const { track: trackFill, recessed } = style.scrollbar;
  const track = { x, y: r.y + 14, w, h: r.h - 28 };
  if (trackFill) p.fill(x, track.y, w, track.h, trackFill);
  else p.dither(track, C.inset, C.lo);
  if (recessed && track.h > 0) {
    p.edge(track, 1, C.blue, C.dark);
    if (track.h > 2) {
      p.edge({ x: x + 1, y: track.y + 1, w: w - 2, h: track.h - 2 }, 1, C.text, null);
      p.fill(x + w - 2, track.y + 1, 1, 1, C.lo);
      p.fill(x + 1, track.y + track.h - 2, 1, 1, C.lo);
    }
  }
  const up = { x, y: r.y, w, h: 14 }, dn = { x, y: r.y + r.h - 14, w, h: 14 };
  if (!recessed) {
    box(p, up, true);
    box(p, dn, true);
  }
  arrow(p, up, true);
  arrow(p, dn, false);
  if (total > view && track.h > (recessed ? 2 : 0)) {
    const idealHeight = Math.max(8, Math.floor(track.h * view / total));
    const th = recessed ? Math.min(track.h, idealHeight) : idealHeight;
    const max = total - view;
    const ty = track.y + Math.floor((track.h - th) * top / max);
    if (recessed) {
      panelFrame(p, { x: x + 2, y: ty + 1, w: w - 3, h: th - 2 });
      p.fill(x + w - 2, ty + 1, 1, 1, C.win);
    } else box(p, { x, y: ty, w, h: th }, true);
  }
  hits.add(up, {
    click: () => onTop(Math.max(0, top - 1)),
    drawPressed: recessed ? (paint) => arrow(paint, up, true, true) : undefined,
  });
  hits.add(dn, {
    click: () => onTop(Math.min(Math.max(0, total - view), top + 1)),
    drawPressed: recessed ? (paint) => arrow(paint, dn, false, true) : undefined,
  });
  hits.add(track, {
    press: (px, py) => {
      const pos = (py - track.y) / track.h;
      onTop(Math.round(pos * Math.max(0, total - view)));
      return (qx, qy) => onTop(Math.round((qy - track.y) / track.h * Math.max(0, total - view)));
    },
  });
  return w;
}

// A 7-pixel triangle in a 14-pixel button: the apex is up or down.
function arrow(p, r, upward, pressed = false) {
  const { recessed, arrowLeft, upTop } = style.scrollbar;
  if (recessed) {
    box(p, r, !pressed, C.btn, 2);
    if (pressed) {
      p.fill(r.x + r.w - 2, r.y + 1, 1, 1, C.lo);
      p.fill(r.x + 1, r.y + r.h - 2, 1, 1, C.lo);
    } else {
      p.fill(r.x + r.w - 2, r.y, 1, 1, C.btn);
      p.fill(r.x, r.y + r.h - 2, 1, 1, C.btn);
      p.fill(r.x + r.w - 1, r.y, 1, 1, C.lo);
      p.fill(r.x, r.y + r.h - 1, 1, 1, C.lo);
    }
  }
  const x = r.x + arrowLeft + Number(pressed);
  const y = r.y + (upward ? upTop : 5) + Number(pressed);
  for (let i = 0; i < 4; i++) {
    if (upward) p.fill(x + 7 - i, y + i, 1 + 2 * i, 1, C.bright);
    else p.fill(x + 4 + i, y + i, 7 - 2 * i, 1, C.bright);
  }
}

// A small bitmap: rows of bits, the leftmost bit first.
export function bitmap(p, x, y, rows, cols, color, scale = 1) {
  rows.forEach((bits, row) => {
    for (let c = 0; c < cols; c++) {
      if ((bits >> (cols - 1 - c)) & 1) p.fill(x + c * scale, y + row * scale, scale, scale, color);
    }
  });
}

// The footer supplies its row height. Standalone bars use the theme height.
export function loadBar(p, x, y, load, h = style.load.height) {
  if (!load) return;
  const { width, segmentCount } = style.load;
  const well = { x, y, w: width, h };
  p.fill(x, y, width, h, C.inset);
  p.bevel(well, 1, false);
  if (segmentCount) {
    drawSegmentedLoad(p, well, load);
    return;
  }

  const { loadingFill, doneFill, dither, loadingInk, doneInk, errorInk } = style.load;
  const done = load.state === 'done';
  const span = width - 2;
  const fill = done ? span : load.state === 'errr' ? 0 : Math.floor(Math.min(1, Math.max(0, load.share)) * span);
  const inner = { x: x + 1, y: y + 1, w: fill, h: h - 2 };
  const color = done ? doneFill : loadingFill;
  if (fill > 0) {
    if (dither) p.dither(inner, color, C.inset);
    else p.fill(inner.x, inner.y, inner.w, inner.h, color);
  }
  const textY = y + Math.ceil((h - RV.rows) / 2);
  p.text(RV, x + 7, textY, load.state, load.state === 'errr' ? errorInk : C.bright);
  if (fill > 0) {
    p.clip(inner);
    p.text(RV, x + 7, textY, load.state, done ? doneInk : loadingInk);
    p.unclip();
  }
}

function drawSegmentedLoad(p, well, { state, share }) {
  const { x, y, w, h } = well;
  const { segmentCount, inset, gap, loadingFill, emptyFill, loadingInk, errorInk } = style.load;
  const innerHeight = h - 2 * inset;
  const font = innerHeight >= uiFont().rows ? uiFont() : RV;
  const textY = centeredY(well, font.rows);
  if (state === 'errr') {
    p.text(font, x + Math.floor((w - textWidth(font, state)) / 2), textY, state, errorInk);
    return;
  }

  const segmentWidth = (w - 2 * inset - (segmentCount - 1) * gap) / segmentCount;
  const filled = state === 'done' ? segmentCount : Math.floor(Math.min(1, Math.max(0, share)) * segmentCount);
  for (let i = 0; i < segmentCount; i++) {
    const left = x + inset + i * (segmentWidth + gap);
    const active = i < filled;
    p.fill(left, y + inset, segmentWidth, innerHeight, active ? loadingFill : emptyFill);
    const letter = state[i - 1];
    if (letter) {
      const textX = left + Math.floor((segmentWidth - textWidth(font, letter)) / 2);
      p.text(font, textX, textY, letter, active ? loadingInk : C.text);
    }
  }
}

// The key bar: evenly spaced cells with the key in a dark box and the name after it. A cell with `click` is a button;
// it is drawn sunken while its toggle is `pressed` or one of its `codes` is in `held`.
// An unfocused tile has no held keys.
export const NO_KEYS = Object.freeze(new Set());

// The player supplies a height for its command rows. Other bars hold one row and abbreviate narrow labels.
export function keyBar(p, hits, r, cells, held, wrapped = false) {
  const rows = wrapped ? Math.max(1, Math.round((r.h + CONTROL_GAP) / CONTROL_ROW)) : 1;
  const cols = Math.ceil(cells.length / rows);
  const ch = wrapped ? CONTROL_H : r.h;
  // A cell sinks only with its own modifiers: a Shift cell with Shift held, any other without Shift; a plain code
  // without Ctrl (a Ctrl key is held as 'Ctrl+' + code). So the environment's Shift combinations sink no tile cell.
  const shift = held.has('ShiftLeft') || held.has('ShiftRight');
  const ctrl = held.has('ControlLeft') || held.has('ControlRight');
  cells.forEach((k, i) => {
    const row = { ...r, y: r.y + Math.floor(i / cols) * CONTROL_ROW, h: ch };
    const cell = rowCell(row, cols, i % cols);
    const { w } = cell;
    const down = k.pressed || (shift === k.key.startsWith('Shift+') &&
      k.codes.some((c) => held.has(c) && (c.startsWith('Ctrl+') || !ctrl)));
    const { clip, labelEndInset } = style.keyBar;
    const font = uiFont();
    const y = centeredY(cell, font.rows);
    box(p, cell, !down, down ? style.button.pressedFill ?? C.btn : C.btn, style.controlBorder);
    if (clip) p.clip(cell);
    if (wrapped) {
      const key = fitText(font, k.key, w - 12);
      const kw = textWidth(font, key);
      p.fill(cell.x + 3, cell.y + 2, kw + 4, 10, C.keycap);
      p.text(font, cell.x + 5, y, key, C.bright);
      const nx = cell.x + 3 + kw + 4 + 3;
      p.text(font, nx, y, fitText(font, k.label, cell.x + w - nx - labelEndInset), C.text);
    } else {
      // A name that does not fit whole is cut to its first two letters, and the key gives way to them, down to one letter.
      let key = fitText(font, k.key, w - 14);
      let label = k.label;
      if (textWidth(font, label) > w - textWidth(font, key) - 16) {
        label = [...label].slice(0, 2).join('');
        key = fitText(font, k.key, Math.max(charAdvance(font, [...k.key][0] || ' '), w - 16 - textWidth(font, label)));
      }
      const keyW = textWidth(font, key);
      p.fill(cell.x + 4, cell.y + 2, keyW + 6, 10, C.keycap);
      p.text(font, cell.x + 7, y, key, C.bright);
      const nx = cell.x + 4 + keyW + 6 + 4;
      p.text(font, nx, y, fitText(font, label, cell.x + w - nx - 2), C.text);
    }
    if (clip) p.unclip();
    if (k.click) hits.add(cell, {
      click: k.click, clickOnRelease: k.clickOnRelease,
      accessible: { id: 'key:' + (k.id ?? k.key), label: k.accessibleLabel ?? k.label, pressed: k.pressed },
    });
  });
}

// The screens that replace the workspace when the screen is too small or the device is a touch-first one: a tile with
// a title and lines of text, or the text alone, centered on the darkest surface.
export function messageScreen(p, size, title, lines) {
  p.fill(0, 0, size.w, size.h, C.dark);
  const lineList = Array.isArray(lines) ? lines : [lines];
  const head = title ? TITLE_H + 6 : 0;
  const { fitWidth, bodyBorder, titleEndInset } = style.message;
  const font = uiFont();
  const w = fitWidth ? Math.min(size.w, 360) : 360;
  const h = 7 + head + 8 + lineList.length * 12 + 8 + 7;
  const frame = { x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2), w, h };
  box(p, frame, true, C.win, 2);
  if (title) {
    const tr = { x: frame.x + 7, y: frame.y + 7, w: frame.w - 14, h: TITLE_H };
    titleBackdrop(p, tr);
    titleLabel(p, tr, title, 20, titleEndInset === null ? Infinity : tr.w - titleEndInset);
  }
  const body = { x: frame.x + 7, y: frame.y + 7 + head, w: frame.w - 14, h: h - 14 - head };
  wellFrame(p, body, C.inset, bodyBorder);
  lineList.forEach((s, i) => p.text(font, body.x + 8, body.y + 8 + i * 12, style.trimWellText ? fitText(font, s, body.w - 16) : s, C.text));
}

// The desktop error stub, centered on the darkest surface: a 360 px box with the code's name on its title plate, the code
// in VGA 2x and the line in the body, and a key bar of one cell, `Enter Return to /`, whose `click` leaves the stub.
// `stub` is { code, line }. The cell is drawn sunken while Enter is in `held`.
export function errorScreen(p, hits, size, { code, line }, held, click) {
  const bounds = p.bounds();
  p.fill(bounds.x, bounds.y, bounds.w, bounds.h, C.dark);
  const bodyH = 48;
  const w = 360, h = 7 + 20 + bodyH + 2 + 14 + 7;
  const frame = { x: Math.round((size.w - w) / 2), y: Math.round((size.h - h) / 2), w, h };
  box(p, frame, true, C.win, 2);
  const { bodyBorder, titleEndInset } = style.message;
  const font = uiFont();
  const name = ERRORS[code].name;
  const tr = { x: frame.x + 7, y: frame.y + 7, w: frame.w - 14, h: TITLE_H };
  titleBackdrop(p, tr);
  titleLabel(p, tr, name, 20, titleEndInset === null ? Infinity : tr.w - titleEndInset);
  const body = { x: frame.x + 7, y: frame.y + 27, w: frame.w - 14, h: bodyH };
  wellFrame(p, body, C.inset, bodyBorder);
  p.text(VGA, body.x + 10, body.y + 8, String(code), C.sel, 2);
  const lx = body.x + 10 + 54 + 12;
  p.text(font, lx, body.y + 20, fitText(font, line, body.x + body.w - 8 - lx), C.text);
  const cell = { x: body.x, y: body.y + body.h + 2, w: body.w, h: 14 };
  keyBar(p, hits, cell, [{ key: 'Enter', label: T.returnTo, codes: ['Enter'], click }], held);
}

export function statusContents(p, r, text) {
  const font = uiFont();
  const width = r.w - 2 * FIELD_TEXT_INSET;
  p.text(font, r.x + FIELD_TEXT_INSET, centeredY(r, font.rows), fitText(font, text, width), style.catalog.statusInk);
}

// The address gives way to the progress and Keyboard fields when the foot panel narrows.
export function footBar(p, r, text, load, appKeys) {
  const font = uiFont();
  const { width: loadWidth, minHeight } = style.load;
  const loadFits = load && r.w > loadWidth + CONTROL_GAP && r.h >= minHeight;
  const available = r.w - (loadFits ? loadWidth + CONTROL_GAP : 0);
  const keyboardWidth = textWidth(font, T.keyboardApp) + 2 * FIELD_TEXT_INSET;
  const [leading, keyboard] = splitRight(r, Math.min(available, keyboardWidth));
  let address = leading;
  if (loadFits) {
    const [field, progress] = splitRight(leading, loadWidth);
    address = field;
    loadBar(p, progress.x, progress.y, load, progress.h);
  }
  if (address.w > 0) {
    box(p, address, false, C.inset);
    p.text(font, address.x + 4, centeredY(address, font.rows), fitText(font, text, address.w - 8), C.bright);
  }
  if (keyboard.w > 0) {
    box(p, keyboard, false, C.inset);
    const label = fitText(font, appKeys ? T.keyboardApp : T.keyboardNone, keyboard.w - 2 * FIELD_TEXT_INSET);
    p.text(font, keyboard.x + FIELD_TEXT_INSET, centeredY(keyboard, font.rows), label, appKeys ? style.keyboard.appInk : style.keyboard.ink);
  }
}
