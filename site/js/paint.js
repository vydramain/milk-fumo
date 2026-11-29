// Drawing on the canvas. Coordinates are layout pixels. Rectangles snap to whole device pixels.
// Text uses the bitmap tables or the browser font from font.js.
import { C, theme } from './theme.js';
import { charAdvance, glyphOf, textGlyphs, textWidth } from './font.js';
import { rasterRect } from './view.js';

export class Paint {
  constructor(ctx, dpr) {
    this.ctx = ctx;
    this.dpr = dpr;
    this.patterns = new Map();
  }

  bounds() {
    const { width, height } = this.ctx.canvas;
    return { x: 0, y: 0, w: width / this.dpr, h: height / this.dpr };
  }

  fill(x, y, w, h, color) {
    const [left, top, width, height] = rasterRect(x, y, w, h, this.dpr);
    if (width <= 0 || height <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(left, top, width, height);
  }

  // A bevel `width` px wide: light on the top and left, dark on the bottom and right; sunken swaps them.
  bevel(r, width, raised) {
    if (theme === 'win-55') {
      this.edge(r, 1, raised ? C.hi : C.blue, raised ? C.blue : C.hi);
      if (width > 1) {
        const inner = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 };
        this.edge(inner, width - 1, raised ? null : C.text, raised ? C.lo : null);
      }
      return;
    }
    const hi = raised ? C.hi : C.lo;
    const lo = raised ? C.lo : C.hi;
    this.edge(r, width, hi, lo);
  }

  edge(r, width, topLeft, bottomRight) {
    if (topLeft) {
      this.fill(r.x, r.y, r.w, width, topLeft);
      this.fill(r.x, r.y, width, r.h, topLeft);
    }
    if (bottomRight) {
      this.fill(r.x, r.y + r.h - width, r.w, width, bottomRight);
      this.fill(r.x + r.w - width, r.y, width, r.h, bottomRight);
    }
  }

  // A checkerboard of two colors, one pixel per cell: the dither of the title bars and the scroll tracks.
  dither(r, a, b) {
    const [left, top, width, height] = rasterRect(r.x, r.y, r.w, r.h, this.dpr);
    if (width <= 0 || height <= 0) return;
    this.ctx.fillStyle = this.pattern(a, b);
    this.ctx.fillRect(left, top, width, height);
  }

  pattern(a, b) {
    const key = a + b;
    if (!this.patterns.has(key)) {
      const c = document.createElement('canvas');
      c.width = 2;
      c.height = 2;
      const g = c.getContext('2d');
      g.fillStyle = a;
      g.fillRect(0, 0, 1, 1);
      g.fillRect(1, 1, 1, 1);
      g.fillStyle = b;
      g.fillRect(1, 0, 1, 1);
      g.fillRect(0, 1, 1, 1);
      this.patterns.set(key, this.ctx.createPattern(c, 'repeat'));
    }
    return this.patterns.get(key);
  }

  // Text at a top-left corner uses `scale` layout pixels per font pixel. Bold widens every run by one
  // font pixel; italic shifts the upper half of the cell one font pixel right.
  text(font, x, y, s, color, scale = 1, bold = false, italic = false) {
    if (font.family) {
      const width = textWidth(font, s);
      if (!width) return x;
      const d = this.dpr;
      this.ctx.save();
      this.ctx.translate(Math.round(x * d), Math.round(y * d));
      this.ctx.scale(scale * d, scale * d);
      this.ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${font.rows}px ${font.family}`;
      this.ctx.fontKerning = 'none';
      this.ctx.textAlign = 'left';
      this.ctx.textBaseline = 'alphabetic';
      this.ctx.fillStyle = color;
      this.ctx.fillText(s.normalize('NFC'), 0, font.ascent, width);
      this.ctx.restore();
      return x + width * scale;
    }
    const bitmap = font.bitmap ?? font;
    const top = y + (font.ascent - bitmap.ascent) * scale;
    const d = this.dpr;
    let cx = x;
    for (const ch of textGlyphs(font, s)) {
      const advance = charAdvance(font, ch);
      // Keep the fallback glyph in the same advance as its proportional counterpart.
      const horizontal = Math.min(advance / bitmap.advance, 1) * scale;
      const left = cx + Math.max(0, Math.floor((advance - bitmap.advance) / 2)) * scale;
      const slotLeft = Math.round(cx * d);
      const slotRight = Math.round((cx + advance * scale) * d);
      const rows = glyphOf(bitmap, font.bitmap ? ch.normalize('NFC') : ch);
      for (let row = 0; row < bitmap.rows; row++) {
        const bits = rows[row] || 0;
        const dx = italic && row < bitmap.rows / 2 ? horizontal : 0;
        let c = 0;
        while (c < bitmap.cols) {
          if (!bitmap.bit(bits, c)) { c++; continue; }
          const start = c;
          while (c < bitmap.cols && bitmap.bit(bits, c)) c++;
          let inkLeft = left + dx + start * horizontal;
          let inkRight = left + dx + (c + (bold ? 1 : 0)) * horizontal;
          if (font.bitmap) {
            if (slotRight <= slotLeft) continue;
            // At 1× a narrow run can round to zero. Keep one pixel inside its advance.
            const first = Math.max(slotLeft, Math.min(slotRight - 1, Math.round(inkLeft * d)));
            const last = Math.max(first + 1, Math.min(slotRight, Math.round(inkRight * d)));
            inkLeft = first / d;
            inkRight = last / d;
          }
          this.fill(inkLeft, top + row * scale, inkRight - inkLeft, scale, color);
        }
      }
      cx += advance * scale;
    }
    return cx;
  }

  // A slanted tab: each row is shifted by whole pixels, so its edges are steps,
  // never anti-aliased. The top row is shifted right by `skew` pixels, the bottom row not at all.
  // Returns the x of each row's left edge, for the caller's borders.
  slant(x, y, w, h, skew, color) {
    const rows = [];
    for (let r = 0; r < h; r++) {
      const shift = Math.round(skew * (h - 1 - r) / (h - 1));
      rows.push(x + shift);
      this.fill(x + shift, y + r, w, 1, color);
    }
    return rows;
  }

  // A picture or a video frame, scaled to a rectangle without smoothing.
  image(src, x, y, w, h) {
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(src, ...rasterRect(x, y, w, h, this.dpr));
  }

  clip({ x, y, w, h }) {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(...rasterRect(x, y, w, h, this.dpr));
    this.ctx.clip();
  }

  unclip() {
    this.ctx.restore();
  }
}
