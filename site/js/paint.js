// Drawing on the canvas. Coordinates are layout pixels. Rectangles snap to whole device pixels.
// Text uses the bitmap tables or the browser font from font.js.
import { C, style } from './theme.js';
import { charAdvance, glyphOf, textGlyphs, textWidth } from './font.js';
import { rasterRect } from './view.js';

const patternsByContext = new WeakMap();

const TEXT_CACHE_BYTES = 1024 * 1024;
const TEXT_MASK_PIXELS = 128 * 1024;
const textRasters = new Map();
let textRasterBytes = 0;
let textMask;

function createTextMask() {
  return document.createElement('canvas').getContext('2d', { willReadFrequently: true });
}

function drawSolidText(ctx, text, x, y, ascent, width, scale) {
  // The loaded face is part of ctx.font. Before it is available, Paint.text uses bitmap glyphs.
  // The origin is snapped to device pixels, so scale and ascent fix the baseline's fractional phase.
  const key = JSON.stringify([ctx.font, ctx.direction, ascent, width, scale, text]);
  let raster = textRasters.get(key);
  if (raster) {
    textRasters.delete(key);
    textRasters.set(key, raster);
  } else {
    const ink = ctx.measureText(text);
    // Allow for overhangs and for hinting at device-pixel scale.
    let left = Math.floor(-ink.actualBoundingBoxLeft * scale) - 1;
    let top = Math.floor((ascent - ink.actualBoundingBoxAscent) * scale) - 1;
    let right = Math.ceil(ink.actualBoundingBoxRight * scale) + 1;
    let bottom = Math.ceil((ascent + ink.actualBoundingBoxDescent) * scale) + 1;
    // fillText can squeeze ink toward its origin when the measured advance exceeds maxWidth.
    if (ink.width > width) {
      left = Math.min(left, -1);
      right = Math.max(right, 1);
      top = Math.min(top, Math.floor(ascent * scale) - 1);
      bottom = Math.max(bottom, Math.ceil(ascent * scale) + 1);
    }
    const cacheable = (right - left) * (bottom - top) <= TEXT_MASK_PIXELS;
    if (!cacheable) {
      // Bound readback for very long runs. Their visible subset depends on the destination.
      left = Math.max(left, -x);
      top = Math.max(top, -y);
      right = Math.min(right, ctx.canvas.width - x);
      bottom = Math.min(bottom, ctx.canvas.height - y);
    }
    const w = right - left, h = bottom - top;
    if (w <= 0 || h <= 0) return;
    const mask = cacheable ? (textMask ??= createTextMask()) : createTextMask();
    const spans = rasterText(mask, ctx, text, ascent, width, scale, { left, top, w, h });
    if (cacheable) {
      const bytes = spans.byteLength + key.length * 2 + 128;
      if (bytes <= TEXT_CACHE_BYTES) {
        while (textRasterBytes + bytes > TEXT_CACHE_BYTES) {
          const [oldKey, oldRaster] = textRasters.entries().next().value;
          textRasters.delete(oldKey);
          textRasterBytes -= oldRaster.bytes;
        }
        raster = { spans, bytes };
        textRasters.set(key, raster);
        textRasterBytes += bytes;
      }
    }
    raster ??= { spans };
  }

  const { spans } = raster;
  // The destination supplies the current color and clip.
  for (let i = 0; i < spans.length; i += 3) {
    ctx.fillRect(x + spans[i], y + spans[i + 1], spans[i + 2], 1);
  }
}

function rasterText(mask, ctx, text, ascent, width, scale, { left, top, w, h }) {
  const buffer = mask.canvas;
  if (Math.max(w, buffer.width) * Math.max(h, buffer.height) > TEXT_MASK_PIXELS) {
    buffer.width = w;
    buffer.height = h;
  } else {
    if (buffer.width < w) buffer.width = w;
    if (buffer.height < h) buffer.height = h;
  }
  mask.clearRect(0, 0, w, h);
  mask.save();
  mask.translate(-left, -top);
  mask.scale(scale, scale);
  mask.font = ctx.font;
  mask.fontKerning = ctx.fontKerning;
  mask.textAlign = ctx.textAlign;
  mask.textBaseline = ctx.textBaseline;
  mask.direction = ctx.direction;
  mask.fillText(text, 0, ascent, width);
  mask.restore();

  // Snap coverage to whole pixels and store contiguous ink as horizontal spans.
  const { data } = mask.getImageData(0, 0, w, h);
  const spans = [];
  for (let row = 0; row < h; row++) {
    const alpha = row * w * 4 + 3;
    let col = 0;
    while (col < w) {
      if (data[alpha + col * 4] < 128) { col++; continue; }
      const start = col++;
      while (col < w && data[alpha + col * 4] >= 128) col++;
      spans.push(left + start, top + row, col - start);
    }
  }
  return Int32Array.from(spans);
}

export class Paint {
  constructor(ctx, dpr) {
    this.ctx = ctx;
    this.dpr = dpr;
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

  // Raised and sunken bevels swap light and dark edges by default.
  bevel(r, width, raised, bottomRight = raised ? style.bevel.shadow : C.hi) {
    const { shadow, inner } = style.bevel;
    this.edge(r, inner ? 1 : width, raised ? C.hi : shadow, bottomRight);
    if (inner && width > 1) {
      const inset = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 };
      this.edge(inset, width - 1, raised ? null : inner.sunken, raised ? inner.raised : null);
    }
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
    // The checker uses device pixels at every scale, and its colors come from the caller.
    let patterns = patternsByContext.get(this.ctx);
    if (!patterns) {
      patterns = new Map();
      patternsByContext.set(this.ctx, patterns);
    }
    const key = JSON.stringify([a, b]);
    if (!patterns.has(key)) {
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
      patterns.set(key, this.ctx.createPattern(c, 'repeat'));
    }
    return patterns.get(key);
  }

  // Text at a top-left corner uses `scale` layout pixels per font pixel. Bold widens every run by one
  // font pixel; italic shifts the upper half of the cell one font pixel right.
  text(font, x, y, s, color, scale = 1, bold = false, italic = false) {
    if (font.family) {
      const width = textWidth(font, s);
      if (!width) return x;
      const d = this.dpr;
      const left = Math.round(x * d), top = Math.round(y * d), zoom = scale * d;
      const text = s.normalize('NFC');
      const ctx = this.ctx;
      ctx.save();
      ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${font.rows}px ${font.family}`;
      ctx.fontKerning = 'none';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = color;
      if (d === 1.5) drawSolidText(ctx, text, left, top, font.ascent, width, zoom);
      else {
        ctx.translate(left, top);
        ctx.scale(zoom, zoom);
        ctx.fillText(text, 0, font.ascent, width);
      }
      ctx.restore();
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
