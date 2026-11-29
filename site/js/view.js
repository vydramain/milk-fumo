import { linkOf } from './catalog.js';

// The view's units, kept by main.js. A layout pixel is `ui` device pixels: the UI scale, 1, 1.5 or 2. `dpr` is the
// device pixel ratio. The app panes place their frames in CSS pixels, so they need both.
export const view = { dpr: 1, ui: 1 };

// Snap both edges so adjacent rectangles share the same device pixel boundary.
export function rasterRect(x, y, w, h, scale) {
  const left = Math.round(x * scale), top = Math.round(y * scale);
  return [left, top, Math.round((x + w) * scale) - left, Math.round((y + h) * scale) - top];
}

export function intersectRects(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w), bottom = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

export function placeOverlay(style, { x, y, w, h }) {
  const [left, top, width, height] = rasterRect(x, y, w, h, view.ui);
  const d = view.dpr;
  style.left = `${left / d}px`;
  style.top = `${top / d}px`;
  style.width = `${width / d}px`;
  style.height = `${height / d}px`;
}

// Resolve the encoded link before comparing it with the browser's address.
export function replaceAddress(path) {
  if (path === undefined) return;
  const want = new URL(linkOf(path), location.href);
  const address = want.pathname + want.search;
  if (address !== location.pathname + location.search) history.replaceState(history.state, '', address);
}
