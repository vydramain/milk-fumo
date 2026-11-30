// The entry point: the canvas, the frame loop, the events; the pocket version in place of the workspace on a
// touch-first device, and the screen that replaces the workspace when the screen is too small.
import { Workspace } from './workspace.js';
import { Pocket, layoutOf } from './pocket.js';
import { Paint } from './paint.js';
import { drawPressedHit, messageScreen } from './widgets.js';
import { T, ERRORS } from './texts.js';
import { linkPath } from './catalog.js';
import { SCREEN_MIN, VIEWPORT_MIN } from './metrics.js';
import { placeOverlay, view } from './view.js';
import { theme, setTheme } from './theme.js';
import { uiFont, win55FontReady } from './font.js';

// The mode is chosen once, at load: a touch-first device gets the pocket version, any other the workspace. A device
// that changes its primary input keeps its mode until the page is reloaded.
const MOBILE = matchMedia('(hover: none) and (pointer: coarse)').matches;
const canvas = document.getElementById('screen');
if (MOBILE) canvas.tabIndex = -1;
const ctx = canvas.getContext('2d');
const controls = document.getElementById('canvas-controls');
const controlNodes = new Map();
const tabLists = new Map();
let ws = null;
let pocket = null;
let queued = false;
let started = false;
let canvasDpr;
let keyboardPressed = null;
const THEME_KEY = 'milk-fumo-theme';

// The layout's unit is a UI pixel: view.ui device pixels, 1, 1.5 or 2 by Shift+S. The canvas buffer is the window in
// device pixels and nothing is smoothed: a font pixel is a whole number of device pixels at 1x and 2x, and 1 or 2 at
// 1.5x, so letters there are uneven.
function dpr() { return window.devicePixelRatio || 1; }

function screenTooSmall() {
  return screen.width < SCREEN_MIN.w || screen.height < SCREEN_MIN.h;
}

// The canvas, in device pixels: the window, or the minimum of the viewport (960x540 CSS pixels) or of the layout
// when the window is smaller. Then the page scrolls.
function canvasSize() {
  const d = dpr();
  const min = ws.minimum();
  return {
    w: Math.max(Math.round(innerWidth * d), Math.round(VIEWPORT_MIN.w * d), Math.ceil(min.w * view.ui)),
    h: Math.max(Math.round(innerHeight * d), Math.round(VIEWPORT_MIN.h * d), Math.ceil(min.h * view.ui)),
  };
}

// The buffer is in device pixels. Its CSS size also changes when only DPR changes.
// The context starts with an identity transform, and Paint restores its temporary transforms.
function fitCanvas(size, d) {
  const widthChanged = canvas.width !== size.w;
  const heightChanged = canvas.height !== size.h;
  if (widthChanged) canvas.width = size.w;
  if (heightChanged) canvas.height = size.h;
  if (widthChanged || canvasDpr !== d) canvas.style.width = size.w / d + 'px';
  if (heightChanged || canvasDpr !== d) canvas.style.height = size.h / d + 'px';
  canvasDpr = d;
}

// Draws a frame.
function draw() {
  queued = false;
  const d = dpr();
  view.dpr = d;
  if (pocket) {
    // The old frame can make the mobile browser widen innerWidth as it turns. Use the layout viewport
    // so the next frame fits the new screen, at the largest whole scale that keeps a 240 px wide layout.
    const { clientWidth, clientHeight } = document.documentElement;
    const size = { w: Math.round(clientWidth * d), h: Math.round(clientHeight * d) };
    fitCanvas(size, d);
    const L = layoutOf(size.w, size.h);
    view.ui = L.k;
    const p = new Paint(ctx, L.k);
    const layout = pocket.prepareFrame(L.w, L.h);
    pocket.render(p, L.w, L.h, p.bounds(), layout);
    drawKeyboardPress(p, pocket.hits.list);
    pocket.applyOverlays();
    syncControls(pocket.hits.list);
    if (pocket.animated()) requestDraw();
    return;
  }
  // The site opens at the largest scale the window holds; a window that shrank below the current scale drops to the largest that fits.
  if (!started) { started = true; view.ui = ws.largestScale(); }
  if (view.ui !== 1 && !ws.fitsScale(view.ui)) view.ui = ws.largestScale();
  const small = screenTooSmall();
  // The fullscreen video is drawn at the window's size, so its panel is always on screen.
  fitCanvas(small || ws.fullVideo ? { w: Math.round(innerWidth * d), h: Math.round(innerHeight * d) } : canvasSize(), d);
  const size = { w: canvas.width, h: canvas.height };
  if (small) messageScreen(new Paint(ctx, 1), size, T.tooSmallTitle, [`${T.tooSmallNeeds} ${SCREEN_MIN.w}x${SCREEN_MIN.h}`, `${T.tooSmallNow} ${screen.width}x${screen.height}`, T.tooSmallHint]);
  else {
    const p = new Paint(ctx, view.ui);
    ws.render(p, Math.floor(size.w / view.ui), Math.floor(size.h / view.ui));
    drawKeyboardPress(p, ws.hits.list);
  }
  ws.applyOverlays(!small);
  syncControls(small ? [] : ws.hits.list);
  if (!small && ws.animated()) requestDraw();
  const cursor = ws.cursorHidden() ? 'none' : '';
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
}

function drawKeyboardPress(p, hits) {
  if (!keyboardPressed || keyboardPressed !== document.activeElement) return;
  const held = hits.find((hit) => hit.on.click && controlNodes.get(hit.accessible?.id)?.element === keyboardPressed);
  if (held) drawPressedHit(p, held);
}

function releaseKeyboardPress() {
  if (!keyboardPressed) return;
  keyboardPressed = null;
  requestDraw();
}

// The transparent controls follow the Canvas hit rectangles so a keyboard focus ring lands on the painted control.
function syncControls(hits) {
  if (!controls) return;
  const focused = document.activeElement;
  const hadFocus = controls.contains(focused);
  const seen = new Set();
  const groups = new Map();
  const standalone = [];
  for (const hit of hits) {
    const a = hit.accessible;
    if (!a) continue;
    seen.add(a.id);
    let node = controlNodes.get(a.id);
    if (!node) {
      const element = document.createElement(a.href ? 'a' : a.range ? 'input' : 'button');
      if (!a.href) element.type = a.range ? 'range' : 'button';
      element.style.cssText = 'position:absolute;margin:0;border:0;padding:0;background:transparent;color:transparent;';
      if (a.range) element.style.appearance = 'none';
      node = { element };
      element.addEventListener(a.range ? 'input' : 'click', (event) => {
        const { r, on, accessible } = node.hit;
        if (accessible.href) event.preventDefault();
        const wasFull = ws?.fullVideo;
        if (ws) ws.prepareActivation(r.x + r.w / 2, r.y + r.h / 2);
        if (accessible.range) accessible.range.set(element.valueAsNumber);
        else (accessible.activate || on.click)();
        if (ws?.fullVideo && !wasFull) ws.showPanel();
        target().requestDraw();
      });
      controlNodes.set(a.id, node);
    }
    node.hit = hit;
    const element = node.element;
    setAttribute(element, 'aria-label', a.label);
    if (a.href) setAttribute(element, 'href', a.href);
    placeOverlay(element.style, hit.r);
    if (a.pressed !== undefined) setAttribute(element, 'aria-pressed', String(a.pressed));
    if (a.current !== undefined) setAttribute(element, 'aria-current', String(a.current));
    if (a.range) {
      const { max, step, value, text } = a.range;
      setAttribute(element, 'max', String(max));
      setAttribute(element, 'step', String(step));
      if (element.valueAsNumber !== value) element.valueAsNumber = value;
      setAttribute(element, 'aria-valuetext', text);
      element.disabled = max === 0;
    }
    if (a.group !== undefined) {
      setAttribute(element, 'role', 'tab');
      setAttribute(element, 'aria-selected', String(a.selected));
      const tabIndex = a.selected ? 0 : -1;
      if (element.tabIndex !== tabIndex) element.tabIndex = tabIndex;
      if (!groups.has(a.group)) groups.set(a.group, []);
      groups.get(a.group).push(element);
    } else standalone.push(element);
  }

  let fallbackId;
  for (const [id, node] of controlNodes) {
    if (seen.has(id)) continue;
    if (node.element === focused) fallbackId = node.hit.accessible.fallback;
    node.element.remove();
    controlNodes.delete(id);
  }

  const lists = [];
  for (const [id, tabs] of groups) {
    let list = tabLists.get(id);
    if (!list) {
      list = document.createElement('div');
      list.setAttribute('role', 'tablist');
      list.setAttribute('aria-label', 'Tiles');
      tabLists.set(id, list);
    }
    orderChildren(list, tabs);
    lists.push(list);
  }
  for (const [id, list] of tabLists) {
    if (groups.has(id)) continue;
    list.remove();
    tabLists.delete(id);
  }
  orderChildren(controls, [...lists, ...standalone]);
  if (hadFocus && document.activeElement !== focused) {
    const activeControl = controlNodes.get(ws ? ws.focus + ':maximize' : 'tab:' + pocket.active)?.element;
    const fallback = controlNodes.get(fallbackId)?.element;
    const next = controls.contains(focused) ? focused
      : fallback ?? activeControl ?? lists[0]?.querySelector('[aria-selected="true"]') ?? standalone[0];
    next?.focus({ preventScroll: true });
  }
}

function orderChildren(parent, children) {
  let at = parent.firstElementChild;
  for (const child of children) {
    if (child !== at) parent.insertBefore(child, at);
    at = child.nextElementSibling;
  }
}

function setAttribute(element, name, value) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function focusFullPanel(focused) {
  if (!ws) return;
  ws.panelFocused = focused;
  if (ws.fullVideo) requestDraw();
}

controls?.addEventListener('focusin', () => focusFullPanel(true));
controls?.addEventListener('focusout', (e) => {
  if (e.target === keyboardPressed) releaseKeyboardPress();
  focusFullPanel(controls.contains(e.relatedTarget));
});

controls?.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
  if (e.target.getAttribute('role') !== 'tab') {
    // Space activates the native button on release. Paint the hold without taking over the click.
    if (e.code === 'Space' && !e.repeat && !e.defaultPrevented && !ws?.mode && e.target instanceof HTMLButtonElement) {
      keyboardPressed = e.target;
      requestDraw();
    }
    return;
  }
  const tabs = [...e.target.parentElement.children];
  const i = tabs.indexOf(e.target);
  let next;
  if (e.key === 'ArrowLeft') next = tabs[(i + tabs.length - 1) % tabs.length];
  else if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
  else if (e.key === 'Home') next = tabs[0];
  else if (e.key === 'End') next = tabs.at(-1);
  if (!next) return;
  e.preventDefault();
  next.focus();
  next.click();
});

function requestDraw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(draw);
}

function toggleTheme() {
  setTheme(theme === 'default' ? 'win-55' : 'default');
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* the theme still changes when storage is unavailable */ }
  requestDraw();
}

// The pointer in the layout's units.
function pointer(e) {
  const r = canvas.getBoundingClientRect();
  const d = dpr() / view.ui;
  return { x: (e.clientX - r.left) * d, y: (e.clientY - r.top) * d, left: r.left, top: r.top };
}

// The pointer goes to the pocket version on a touch-first device, else to the workspace.
const target = () => pocket || ws;

canvas.addEventListener('pointerdown', (e) => {
  if (!MOBILE && screenTooSmall()) return;
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  const { x, y, left, top } = pointer(e);
  if (pocket) pocket.pointerDown(x, y);
  else ws.pointerDown(x, y, { left, top });
});
canvas.addEventListener('pointermove', (e) => {
  const { x, y } = pointer(e);
  target().pointerMove(x, y);
});
canvas.addEventListener('pointerup', (e) => {
  const { x, y } = pointer(e);
  target().pointerUp(x, y);
});
canvas.addEventListener('pointercancel', (e) => {
  if (pocket) { pocket.cancel(); return; }
  const { x, y } = pointer(e);
  ws.pointerUp(x, y, true);
});
// A double click on a video's frame, or anywhere in its fullscreen, toggles the fullscreen.
canvas.addEventListener('dblclick', (e) => {
  if (screenTooSmall() || MOBILE) return;
  const { x, y } = pointer(e);
  if (ws.doubleClick(x, y)) requestDraw();
});
canvas.addEventListener('wheel', (e) => {
  if (!MOBILE && screenTooSmall()) return;
  const { x, y } = pointer(e);
  if (target().wheel(x, y, e.deltaY)) {
    e.preventDefault();
    target().requestDraw();
  }
}, { passive: false });

window.addEventListener('keydown', (e) => {
  if (screenTooSmall() || MOBILE || e.defaultPrevented) return;
  if (e.code === 'Tab') {
    if (ws.fullVideo) ws.showPanel();
    if (e.target !== canvas || e.shiftKey) return;
  }
  if (controls?.contains(e.target) && !e.shiftKey && !ws.mode) return;
  // A Ctrl combination is held as 'Ctrl+' + code too, for the cells of Ctrl keys.
  const codes = e.ctrlKey ? [e.code, 'Ctrl+' + e.code] : [e.code];
  if (codes.some((c) => !ws.held.has(c))) { codes.forEach((c) => ws.held.add(c)); requestDraw(); }
  if (ws.key(e)) {
    e.preventDefault();
    ws.requestDraw();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') releaseKeyboardPress();
  if (MOBILE) return;
  if (ws.held.delete(e.code) | ws.held.delete('Ctrl+' + e.code)) requestDraw();
});

// A click that goes into an app's frame gives the focus to that app's tile. Keys released outside the window are lost.
window.addEventListener('blur', () => {
  releaseKeyboardPress();
  if (MOBILE) return;
  ws.held.clear();
  requestDraw();
  const el = document.activeElement;
  if (el && el.tagName === 'IFRAME') {
    ws.focusApp(el);
    ws.requestDraw();
  }
});

// The apps' messages: each app is checked against its own frame.
window.addEventListener('message', (e) => {
  for (const app of target().apps()) app.message(e);
});

// Leaving the browser's fullscreen (Esc, or the browser's own controls) returns the video to its tile.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) { if (pocket) pocket.fullscreen(false); else ws.fullVideo = null; }
  requestDraw();
});

window.addEventListener('resize', requestDraw);
// A scrollbar from the old Pocket frame can disappear after the window resize without another window event.
if (MOBILE) window.visualViewport?.addEventListener('resize', requestDraw);

// DPR can change while the CSS viewport keeps its size. Follow the current resolution after each change.
function watchDpr() {
  matchMedia(`(resolution: ${dpr()}dppx)`).addEventListener?.('change', () => {
    watchDpr();
    requestDraw();
  }, { once: true });
}
watchDpr();

// The link and the server's error code are read once, at load. nginx's error page (error.html) carries its status in
// <meta name="error">, and a plain line under #fallback for the case that this script never runs; any other page has
// neither. A code from the server, or a broken link, gives the error stub; a good link gives the path to open. The mode
// gets all three; the pocket version reads them in a later step.
document.getElementById('fallback')?.remove();
const link = linkPath(location.search);
const served = Number(document.querySelector('meta[name="error"]')?.content);
const code = ERRORS[served] ? served : link && link.code;
try { setTheme(localStorage.getItem(THEME_KEY)); } catch { /* use the default when storage is unavailable */ }
const start = { history: true, link: link && link.path, stub: code ? { code, line: ERRORS[code].line } : null, toggleTheme };
if (MOBILE) pocket = new Pocket(requestDraw, start);
else ws = new Workspace(requestDraw, start);
requestDraw();
win55FontReady.then((loaded) => {
  if (loaded && uiFont().family) requestDraw();
});
