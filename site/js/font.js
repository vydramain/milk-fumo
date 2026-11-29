// Bitmap fonts for the default theme and a proportional browser font for win-55.
import { RV_FONT, VGA_9X16 } from './font_data.js';
import { ROW } from './metrics.js';
import { style } from './theme.js';

// rv_font: 8x8 cell, 5x7 ink, advance 6. Row bit 7 is the leftmost column.
export const RV = {
  glyphs: RV_FONT, cols: 8, rows: 8, ascent: 7, advance: 6, bit: (row, c) => (row >> (7 - c)) & 1,
  // Line boxes specify spacing and inset for the UI text roles.
  lines: {
    body: { height: 12, top: 0 },
    heading: { height: 18, top: 0 },
    listHeader: { height: 13, top: 3 },
    listRow: { height: ROW, top: 2 },
    pocketListHeader: { height: 12, top: 2, fillHeight: 11 },
    pocketListRow: { height: 16, top: 4 },
    catalogStatus: { height: 14 },
    noteKeycap: { height: 10, top: 1 },
  },
};
// PxPlus IBM VGA 9x16: 9 columns, advance 9. Row bit 8 is the leftmost column.
export const VGA = { glyphs: VGA_9X16, cols: 9, rows: 16, ascent: 15, advance: 9, bit: (row, c) => (row >> (8 - c)) & 1 };

const regularLine = { height: 18, top: 3 };
let win55Loaded = false;
const win55 = {
  get family() { return win55Loaded ? '"Win55 UI Bitmap", sans-serif' : undefined; },
  bitmap: RV,
  rows: 12, ascent: 10, lineTop: regularLine.top,
  advance: 12, // Reserve an em for characters supplied by the browser's fallback.
  lines: {
    body: regularLine,
    heading: { height: 2 * regularLine.height, top: 2 * regularLine.top },
    listHeader: regularLine,
    listRow: regularLine,
    pocketListHeader: { ...regularLine, fillHeight: regularLine.height },
    pocketListRow: regularLine,
    catalogStatus: regularLine,
    noteKeycap: regularLine,
  },
};

// Win55-Regular-12.ttf cmap and hmtx at 12 px (1200 units/em). Each hexadecimal digit is one
// character's advance in pixels, starting at the listed code point. Zero marks a missing glyph.
const win55Advances = new Map();
for (const [first, widths] of [
  [0x0020, '32486a72444633246666666666236666b8788768826868887887888a88634368'],
  [0x0060, '3765664662362a666646466a6664246'],
  [0x00a0, '327668264a5763a8465537723447aab6888888c8777733449888888688888877'],
  [0x00e0, '777777a566663344666666668666666687878785858585889776767676768686'],
  [0x0120, '868686a7554455332284648666363646474868686986868686ba848584767676'],
  [0x0160, '76848684868686868686aa8686666663'],
  [0x0192, '6'],
  [0x01fa, '87ca88'],
  [0x0218, '7684'],
  [0x02c6, '4404'],
  [0x02d8, '524355'],
  [0x037e, '3000003582ab5090a95876876882888878870688a8a848756367666556626666'],
  [0x03be, '56765766898846668'],
  [0x0401, '7a687246dba7088877697c78878888878888897aba978b8765486a5666786666'],
  [0x0441, '566a67689886587067456243b976066'],
  [0x0490, '65'],
  [0x1e80, 'aaaaaa'],
  [0x1ef2, '86'],
  [0x2010, '3338dd0833335550665000a'],
  [0x2030, 'c03500000440505000007'],
  [0x207f, '4'],
  [0x20a3, '7600c00008'],
  [0x2105, 'a'],
  [0x2113, '500c'],
  [0x2122, 'a0008'],
  [0x212e, '6'],
  [0x215b, 'abba'],
  [0x2190, '848484'],
  [0x21a8, '4'],
  [0x2202, '60008'],
  [0x220f, '80860070002800089'],
  [0x2229, '606'],
  [0x2248, '6'],
  [0x2260, '760066'],
  [0x2302, '6'],
  [0x2310, '6'],
  [0x2320, '44'],
  [0x2500, 'a02'],
  [0x250c, '60006000600060006'],
  [0x2524, '6'],
  [0x252c, 'a'],
  [0x2534, 'a'],
  [0x253c, 'a'],
  [0x2550, 'a4677677677677677677aaaaaaaaa'],
  [0x2580, 'a000a000a000500069aa'],
  [0x25a0, '78'],
  [0x25aa, '44d000008'],
  [0x25ba, '908'],
  [0x25c4, '900000760006'],
  [0x25d8, '88'],
  [0x25e6, '4'],
  [0x263a, '888000606'],
  [0x2660, '600706600057'],
  [0xf001, '66003'],
  [0xfb01, '66'],
]) {
  for (let i = 0; i < widths.length; i++) {
    const width = parseInt(widths[i], 16);
    if (width) win55Advances.set(String.fromCodePoint(first + i), width);
  }
}

const url = new URL('../fonts/win55/Win55-Regular-12.ttf', import.meta.url);
async function loadWin55Font() {
  try {
    document.fonts.add(await new FontFace('Win55 UI Bitmap', `url("${url}")`).load());
    win55Loaded = true;
    return true;
  } catch {
    return false;
  }
}

export const win55FontReady = loadWin55Font();

export function uiFont() {
  return style.font === 'proportional' ? win55 : RV;
}

// Box and rule characters that rv_font lacks, drawn as rows of its 8x8 cell: a middle dot, a vertical bar, and
// horizontal rules on the middle row (row 3 of the 7-row ink), in the same pixel weight as the letters.
const RULES = {
  0x00b7: [0, 0, 0, 0, 0b01000000, 0, 0, 0],                       // ·
  0x2502: [0b00100000, 0b00100000, 0b00100000, 0b00100000, 0b00100000, 0b00100000, 0b00100000, 0b00100000], // │
  0x2500: [0, 0, 0, 0b11111000, 0, 0, 0, 0],                       // ─
  0x2014: [0, 0, 0, 0b11111100, 0, 0, 0, 0],                       // —
};

// Characters the tables do not have, drawn as their nearest ASCII form. A glyph is one cell, so the width holds.
const SUBSTITUTE = {
  '│': '|', '─': '-', '—': '-', '·': '.', '–': '-', '…': '.', '×': 'x',
  '“': '"', '”': '"', '‘': "'", '’': "'", '→': '>', '←': '<', '›': '>', '‹': '<',
};

export function glyphOf(font, ch) {
  const code = ch.codePointAt(0);
  if (font.glyphs[code]) return font.glyphs[code];
  if (font === RV && RULES[code]) return RULES[code];
  const sub = SUBSTITUTE[ch];
  return (sub && font.glyphs[sub.codePointAt(0)]) || font.glyphs[0];
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function* graphemes(text) {
  for (const { segment } of graphemeSegmenter.segment(text)) yield segment;
}

export function textGlyphs(font, text) {
  return font === win55 && /[^\x20-\x7e]/.test(text) ? graphemes(text) : text;
}

export function charAdvance(font, ch) {
  return (font === win55 ? win55Advances.get(ch.normalize('NFC')) : undefined) ?? font.advance;
}

// Width in layout pixels of the text's allocated area.
export function textWidth(font, text, scale = 1) {
  if (font !== win55) return [...text].length * font.advance * scale;
  let width = 0;
  for (const ch of textGlyphs(font, text)) width += charAdvance(font, ch);
  return width * scale;
}

// The text cut to the longest prefix that fits the width.
export function fitText(font, text, width, scale = 1) {
  if (font !== win55) {
    const n = Math.max(0, Math.floor(width / (font.advance * scale)));
    return [...text].slice(0, n).join('');
  }
  let length = 0, used = 0;
  for (const ch of textGlyphs(font, text)) {
    used += charAdvance(font, ch);
    if (used * scale > width) break;
    length += ch.length;
  }
  return text.slice(0, length);
}

// Cuts text into the longest pieces that fit the width; a piece never starts with a space.
export function wrapText(font, text, width, scale = 1) {
  const fixedMax = Math.max(1, Math.floor(width / (font.advance * scale)));
  const lines = [];
  for (const para of text.split('\n')) {
    let rest = para;
    do {
      const chars = [...textGlyphs(font, rest)];
      const max = font === win55 ? Math.max(1, [...textGlyphs(font, fitText(font, rest, width, scale))].length) : fixedMax;
      if (chars.length <= max) { lines.push(rest); break; }
      let cut = max;
      while (cut > 0 && chars[cut] !== ' ') cut--;
      if (cut === 0) cut = max;
      lines.push(chars.slice(0, cut).join('').replace(/\s+$/, ''));
      rest = chars.slice(cut).join('').replace(/^\s+/, '');
    } while (rest.length);
  }
  return lines;
}
