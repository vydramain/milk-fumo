// Markdown notes: the parser and the layout. The layout gives drawing operations in the note's own
// coordinates, so scrolling is one offset. Supported: #, ## and ### headings, paragraphs, lists, quotes, rules,
// fenced code, **bold**, *italic*, [key] keycaps, [text](address) links, and the {{actions}} line: the tutorial's table.
import { CODE_LINE } from './metrics.js';
import { VGA, uiFont, textWidth } from './font.js';
import { C, style } from './theme.js';
import { TUTORIAL_ACTIONS } from './texts.js';

export function parse(text) {
  const blocks = [];
  let para = null, list = null, code = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    if (code) {
      if (raw.trim().startsWith('```')) { blocks.push({ type: 'code', lines: code }); code = null; }
      else code.push(raw);
      continue;
    }
    const line = raw.trimEnd();
    if (line.trim().startsWith('```')) { para = list = null; code = []; continue; }
    if (line.trim() === '') { para = list = null; continue; }
    if (line.startsWith('# ')) { para = list = null; blocks.push({ type: 'h1', text: line.slice(2) }); continue; }
    if (line.startsWith('### ')) { para = list = null; blocks.push({ type: 'h3', text: line.slice(4) }); continue; }
    if (line.startsWith('## ')) { para = list = null; blocks.push({ type: 'h2', text: line.slice(3) }); continue; }
    if (/^(---|\*\*\*|___)$/.test(line)) { para = list = null; blocks.push({ type: 'hr' }); continue; }
    if (line.trim() === '{{actions}}') { para = list = null; blocks.push({ type: 'actions' }); continue; }
    if (line.startsWith('> ')) { para = list = null; blocks.push({ type: 'quote', text: line.slice(2) }); continue; }
    if (/^[-*] /.test(line)) {
      if (!list) { list = { type: 'ul', items: [] }; blocks.push(list); }
      list.items.push(line.slice(2));
      para = null;
      continue;
    }
    if (!para) { para = { type: 'p', text: line.trim() }; blocks.push(para); list = null; }
    else para.text += ' ' + line.trim();
  }
  if (code) blocks.push({ type: 'code', lines: code });
  return blocks;
}

// A link address is kept only if it is safe: an http(s) address without spaces, or a relative one that
// does not start with // and has no spaces, colons, ampersands or backslashes.
export function safeHref(href) {
  if (/^https?:\/\/\S+$/.test(href)) return true;
  return !href.startsWith('//') && !/[\s:&\\]/.test(href);
}

// Inline tokens: words, spaces, keycaps and links. **bold** and *italic* spans mark their words with a style.
export function tokens(text, style) {
  const out = [];
  const re = /\*\*(.+?)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)]+)\)|\[([^\]]+)\]/g;
  const words = (s, link) => {
    for (const piece of s.split(/( +)/)) {
      if (!piece) continue;
      out.push(piece[0] === ' ' ? { kind: 'space' } : { kind: 'word', text: piece, link, style });
    }
  };
  let last = 0, m;
  while ((m = re.exec(text))) {
    words(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(...tokens(m[1], 'b'));
    else if (m[2] !== undefined) out.push(...tokens(m[2], 'i'));
    else if (m[3] !== undefined) words(m[3], safeHref(m[4]) ? { href: m[4], label: m[3] } : undefined);
    else out.push({ kind: 'key', text: m[5] });
    last = re.lastIndex;
  }
  words(text.slice(last));
  return out;
}

function tokenWidth(font, t) {
  if (t.kind === 'space') return textWidth(font, ' ');
  return textWidth(font, t.text) + (t.kind === 'key' ? 6 : 0);
}

// Greedy fill of tokens into lines of a width. Leading and trailing spaces are dropped.
export function fill(toks, width) {
  const font = uiFont();
  const lines = [];
  let cur = [], w = 0;
  for (const t of toks) {
    if (t.kind === 'space' && cur.length === 0) continue;
    const tw = tokenWidth(font, t);
    if (w + tw > width && cur.length) {
      while (cur.length && cur.at(-1).kind === 'space') cur.pop();
      lines.push(cur);
      cur = [];
      w = 0;
      if (t.kind === 'space') continue;
    }
    cur.push(t);
    w += tw;
  }
  while (cur.length && cur.at(-1).kind === 'space') cur.pop();
  if (cur.length || lines.length === 0) lines.push(cur);
  return lines;
}

// Draws one line of tokens at (x, y). Keycaps are raised boxes; links are bright with a dotted underline;
// bold words are bright and one pixel thicker; italic words lean.
// A heading's lines: whole words that fit `width` at `scale`; a word wider than that stands on its own line.
function wrapWords(font, text, width, scale = 1) {
  const lines = [];
  for (const word of text.split(' ')) {
    const joined = lines.length ? lines.at(-1) + ' ' + word : word;
    if (lines.length && textWidth(font, joined, scale) <= width) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

function emitLine(L, line, x, y, color) {
  const font = uiFont();
  const { height: lineH, top: lineTop } = font.lines.body;
  const textY = y + lineTop;
  let cx = x;
  for (const t of line) {
    const w = tokenWidth(font, t);
    if (t.kind === 'space') { cx += w; continue; }
    if (t.kind === 'key') {
      const { height: h, top } = font.lines.noteKeycap;
      L.ops.push({ op: 'rect', x: cx, y, w, h, color: C.btn });
      L.ops.push({ op: 'bevel', x: cx, y, w, h, width: 1, raised: true });
      L.ops.push({ op: 'text', x: cx + 3, y: y + top, font, scale: 1, color: C.bright, s: t.text });
      cx += w;
      continue;
    }
    const link = t.link;
    const bold = t.style === 'b', italic = t.style === 'i';
    L.ops.push({ op: 'text', x: cx, y: textY, font, scale: 1, color: link ? style.markdown.link : bold ? C.bright : color, s: t.text, bold, italic });
    if (link) {
      for (let i = 0; i < w; i += 2) L.ops.push({ op: 'rect', x: cx + i, y: y + (style.markdown.underlineTop ?? lineH - 1), w: 1, h: 1, color: C.sel });
      if (!L.links.has(link)) L.links.set(link, L.links.size);
      L.hits.push({ x: cx, y, w, h: lineH, href: link.href, label: link.label, linkId: L.links.get(link) });
    }
    cx += w;
  }
}

const ICON_CHECK = [0b00000, 0b00001, 0b00010, 0b10100, 0b01000];
const ICON_ARROW = [0b10000, 0b11000, 0b11100, 0b11000, 0b10000];

// Lays out the blocks for a width. `progress(action)` gives 'done', 'next' or 'none' for the tutorial table;
// `actions` are its rows: the desktop's, or the pocket version's, whose actions have a `touch` way instead.
// Returns { ops, hits, height }.
export function layout(blocks, width, progress = () => 'none', actions = TUTORIAL_ACTIONS) {
  const L = { ops: [], hits: [], links: new Map() };
  const font = uiFont();
  const { height: lineH, top: lineTop } = font.lines.body;
  const { height: headingLine, top: headingTop } = font.lines.heading;
  const headingRule = headingLine + 3;
  let y = 0;
  for (const b of blocks) {
    if (b.type === 'h1') {
      const lines = wrapWords(font, b.text, width, 2);
      lines.forEach((s, i) => L.ops.push({ op: 'text', x: 0, y: y + headingTop + i * headingLine, font, scale: 2, color: C.bright, s }));
      y += (lines.length - 1) * headingLine;
      L.ops.push({ op: 'rect', x: 0, y: y + headingRule, w: width, h: 1, color: C.lo });
      L.ops.push({ op: 'rect', x: 0, y: y + headingRule + 1, w: width, h: 1, color: C.hi });
      y += headingRule + 10;
    } else if (b.type === 'h2') {
      y += 12;
      const lines = wrapWords(font, b.text, width);
      lines.forEach((s, i) => L.ops.push({ op: 'text', x: 0, y: y + lineTop + i * lineH, font, scale: 1, color: C.bright, s }));
      y += (lines.length - 1) * lineH;
      const x = textWidth(font, lines.at(-1)) + 6;
      if (style.markdown.headingRule === 'line') L.ops.push({ op: 'rect', x, y: y + 6, w: Math.max(0, width - x), h: 1, color: C.lo });
      else L.ops.push({ op: 'dither', x, y: y + 4, w: Math.max(0, width - x), h: 4, a: C.lo, b: C.inset });
      y += lineH + 2;
    } else if (b.type === 'h3') {
      y += 4;
      for (const s of wrapWords(font, b.text, width)) {
        L.ops.push({ op: 'text', x: 0, y: y + lineTop, font, scale: 1, color: C.bright, s, bold: true });
        y += lineH + 2;
      }
    } else if (b.type === 'p') {
      for (const line of fill(tokens(b.text), width)) { emitLine(L, line, 0, y, C.text); y += lineH; }
      y += 7;
    } else if (b.type === 'ul') {
      for (const item of b.items) {
        fill(tokens(item), width - 12).forEach((line, i) => {
          if (i === 0) L.ops.push({ op: 'rect', x: 2, y: y + 4, w: 4, h: 4, color: C.sel });
          emitLine(L, line, 12, y, C.text);
          y += lineH;
        });
        y += 2;
      }
      y += 5;
    } else if (b.type === 'quote') {
      const top = y;
      for (const line of fill(tokens(b.text), width - 10)) { emitLine(L, line, 10, y, C.text); y += lineH; }
      L.ops.push({ op: 'rect', x: 0, y: top, w: 2, h: y - top, color: C.sel });
      y += 8;
    } else if (b.type === 'hr') {
      y += 8;
      L.ops.push({ op: 'rect', x: 0, y, w: width, h: 1, color: C.lo });
      L.ops.push({ op: 'rect', x: 0, y: y + 1, w: width, h: 1, color: C.hi });
      y += 10;
    } else if (b.type === 'code') {
      const h = b.lines.length * CODE_LINE + 8;
      L.ops.push({ op: 'rect', x: 0, y, w: width, h, color: style.markdown.code });
      b.lines.forEach((s, i) => L.ops.push({ op: 'text', x: 6, y: y + 4 + i * CODE_LINE, font: VGA, scale: 1, color: C.ct, s }));
      y += h + 8;
    } else if (b.type === 'actions') {
      y = actions[0].touch ? layoutActionsStacked(L, width, y, progress, actions, (a) => [a.touch])
        : layoutActions(L, width, y, progress);
    }
  }
  return { ops: L.ops, hits: L.hits, height: y };
}

// The narrowest column the three-column table keeps; a narrower tile lists each action's ways in lines under it.
const MIN_COLUMN = 90;

// The tutorial's table: a mark column, the action, the mouse way and the keyboard way.
function layoutActions(L, width, y0, progress) {
  const font = uiFont();
  const { height: lineH } = font.lines.body;
  const { height: headH, top: headTop } = font.lines.listHeader;
  const mark = 14;
  const todo = Math.max(...TUTORIAL_ACTIONS.map((a) => textWidth(font, a.todo))) + 10;
  const mouse = Math.floor((width - mark - todo) * 0.45);
  const keys = width - mark - todo - mouse;
  if (mouse < MIN_COLUMN || keys < MIN_COLUMN) return layoutActionsStacked(L, width, y0, progress);
  const at = { todo: mark, mouse: mark + todo, keys: mark + todo + mouse };
  let y = y0;
  L.ops.push({ op: 'rect', x: 0, y, w: width, h: headH, color: C.win });
  const hy = y + headTop;
  L.ops.push({ op: 'text', x: at.todo + 3, y: hy, font, scale: 1, color: C.bright, s: 'To do' });
  L.ops.push({ op: 'text', x: at.mouse + 3, y: hy, font, scale: 1, color: C.bright, s: 'Mouse' });
  L.ops.push({ op: 'text', x: at.keys + 3, y: hy, font, scale: 1, color: C.bright, s: 'Keyboard' });
  y += headH + 1;
  for (const action of TUTORIAL_ACTIONS) {
    const state = progress(action);
    const cols = [
      fill(tokens(action.todo), todo - 6),
      fill(tokens(action.mouse), mouse - 6),
      fill(tokens(action.keys), keys - 6),
    ];
    const h = Math.max(...cols.map((c) => c.length)) * lineH + 6;
    const color = state === 'next' ? C.bright : C.text;
    if (state === 'next') L.ops.push({ op: 'rect', x: 0, y, w: width, h, color: style.markdown.nextAction });
    if (state === 'done') L.ops.push({ op: 'icon', x: 3, y: y + 3, rows: ICON_CHECK, color: C.sel });
    if (state === 'next') L.ops.push({ op: 'icon', x: 3, y: y + 3, rows: ICON_ARROW, color: C.sel });
    cols[0].forEach((line, i) => emitLine(L, line, at.todo + 3, y + 3 + i * lineH, color));
    cols[1].forEach((line, i) => emitLine(L, line, at.mouse + 3, y + 3 + i * lineH, color));
    cols[2].forEach((line, i) => emitLine(L, line, at.keys + 3, y + 3 + i * lineH, color));
    L.ops.push({ op: 'rect', x: 0, y: y + h - 1, w: width, h: 1, color: C.lo });
    y += h;
  }
  return y + 8;
}

// The table of a narrow tile: each action, then its ways under it: the mouse and the keyboard, or the touch.
const DESK_WAYS = (a) => ['Mouse: ' + a.mouse, 'Keyboard: ' + a.keys];
function layoutActionsStacked(L, width, y0, progress, actions = TUTORIAL_ACTIONS, waysOf = DESK_WAYS) {
  const mark = 14, indent = 14;
  const lineH = uiFont().lines.body.height;
  let y = y0;
  for (const action of actions) {
    const state = progress(action);
    const todo = fill(tokens(action.todo), width - mark - 6);
    const ways = waysOf(action).flatMap((w) => fill(tokens(w), width - mark - indent - 6));
    const color = state === 'next' ? C.bright : C.text;
    const h = (todo.length + ways.length) * lineH + 6;
    if (state === 'next') L.ops.push({ op: 'rect', x: 0, y, w: width, h, color: style.markdown.nextAction });
    if (state === 'done') L.ops.push({ op: 'icon', x: 3, y: y + 3, rows: ICON_CHECK, color: C.sel });
    if (state === 'next') L.ops.push({ op: 'icon', x: 3, y: y + 3, rows: ICON_ARROW, color: C.sel });
    todo.forEach((line, i) => emitLine(L, line, mark + 3, y + 3 + i * lineH, color));
    ways.forEach((line, i) => emitLine(L, line, mark + indent + 3, y + 3 + (todo.length + i) * lineH, color));
    L.ops.push({ op: 'rect', x: 0, y: y + h - 1, w: width, h: 1, color: C.lo });
    y += h;
  }
  return y + 8;
}
