import { TITLE_LABEL_PAD } from './metrics.js';
import { KIND } from './catalog.js';

export let theme = 'default';

export function setTheme(name) {
  theme = name === 'win-55' ? 'win-55' : 'default';
  [C, style] = THEMES[theme];
}

// The palette: the editor's tokens and vgui2-deck's states (README, Palette), and Catppuccin Mocha for the wells.
const DEFAULT = {
  win: '#4C5844',      // main surface
  inset: '#3E4637',    // sunken areas and fields
  btn: '#4E5744',      // buttons
  sel: '#958831',      // selection, brass
  hi: '#7E8776',       // light bevel
  lo: '#32392C',       // dark bevel
  dark: '#282E20',     // darkest surface
  text: '#D8DED3',
  bright: '#F1F2F0',
  dim: '#758666',
  cb: '#1e1e2e',       // well background
  crust: '#11111b',
  ct: '#cdd6f4',
  cs: '#a6adc8',
  csurf: '#585b70',
  cov: '#6c7086',
  cur: '#313244',      // cursor row inside a navy well
  green: '#a6e3a1',
  teal: '#94e2d5',
  peach: '#fab387',
  blue: '#89b4fa',
  mauve: '#cba6f7',
  yellow: '#f9e2af',
  red: '#f38ba8',
};

// win-55-ui beta-0.8.0, src/palette.css and the panel and indent borders.
export const WIN55 = {
  win: '#CBCBCB',
  inset: '#FFFFFF',
  btn: '#CBCBCB',
  sel: '#000080',
  hi: '#FFFFFF',
  lo: '#555555',
  dark: '#BFBFBF',
  text: '#000000',
  bright: '#000000',
  dim: '#555555',
  cb: '#FFFFFF',
  crust: '#999999',
  ct: '#000000',
  cs: '#555555',
  csurf: '#CBCBCB',
  cov: '#555555',
  cur: '#BFBFBF',
  green: '#005500',
  teal: '#006666',
  peach: '#AA5500',
  blue: '#0000AA',
  mauve: '#AA00AA',
  yellow: '#FFFF55',
  red: '#AA0000',
  track: '#999999',
};

// Component colors, metrics and drawing styles shared by Desktop and Pocket.
const DEFAULT_STYLE = {
  themeTogglePressed: false,
  font: 'bitmap',
  desktop: { themeInCommands: false },
  bevel: { shadow: DEFAULT.lo },
  title: {
    gradient: null, clockBorder: 0,
    label: { ink: DEFAULT.bright, plate: { fill: DEFAULT.win, padding: TITLE_LABEL_PAD }, shadow: null, bold: false, clip: false },
  },
  focus: DEFAULT.sel,
  tab: { shape: 'slanted', border: 0, compact: false, hitOverhang: 6 },
  panel: { cornerShadow: null },
  button: { pressedFill: DEFAULT.inset, pressOffset: 0, trimLabel: false, redrawPressed: false },
  controlBorder: 1,
  fieldBorder: 1,
  fieldTextTop: 3,
  trimWellText: false,
  imageWellBorder: 0,
  appWellBorder: 1,
  scrollbar: { track: null, recessed: false, arrowLeft: 0, upTop: 5 },
  load: {
    loadingFill: DEFAULT.sel, doneFill: DEFAULT.sel, dither: true,
    loadingInk: DEFAULT.dark, doneInk: DEFAULT.dark, errorInk: DEFAULT.bright,
  },
  keyBar: { padding: 10, clip: false, labelEndInset: 0 },
  message: { fitWidth: false, bodyBorder: 0, titleEndInset: null, clipHint: false },
  media: {
    wellBorder: 0, videoLabel: DEFAULT.cov, track: DEFAULT.inset, trackBorder: 1, volumeDither: true,
    fitPocketAudio: false, currentRow: DEFAULT.cur, currentInk: null, fullWidthHighlight: false,
  },
  catalog: {
    selectionInk: DEFAULT.dark, idleCursor: DEFAULT.lo, idleCursorInk: null, trimColumn: false,
    viewButton: 'fixed-label', launcher: 'keycap', statusFill: null, statusBorder: 1, statusInk: DEFAULT.text,
  },
  keyboard: { ink: DEFAULT.cov, appInk: DEFAULT.sel },
  markdown: { link: DEFAULT.bright, underlineTop: 9, headingRule: 'dither', code: DEFAULT.cb, nextAction: DEFAULT.inset },
};

const WIN55_STYLE = {
  themeTogglePressed: true,
  font: 'proportional',
  desktop: { themeInCommands: true },
  bevel: { shadow: WIN55.blue, inner: { raised: WIN55.lo, sunken: WIN55.text } },
  title: {
    gradient: { start: '#5555ff', end: WIN55.blue }, clockBorder: 1,
    label: { ink: WIN55.hi, plate: null, shadow: WIN55.text, bold: true, clip: true },
  },
  focus: '#4444AA',
  tab: { shape: 'rectangular', border: 2, compact: true, hitOverhang: 4 },
  panel: { cornerShadow: WIN55.blue },
  button: { pressedFill: null, pressOffset: 1, trimLabel: true, redrawPressed: true },
  controlBorder: 2,
  fieldBorder: 2,
  fieldTextTop: 1,
  trimWellText: true,
  imageWellBorder: 2,
  appWellBorder: 2,
  scrollbar: { track: WIN55.track, recessed: true, arrowLeft: -1, upTop: 4 },
  load: {
    borderBottomRight: WIN55.lo,
    loadingFill: WIN55.sel, doneFill: '#00AA00', dither: false, // CGA green from the Win-55 progress demo.
    loadingInk: WIN55.hi, doneInk: WIN55.text, errorInk: WIN55.red,
  },
  keyBar: { padding: 12, clip: true, labelEndInset: 2 },
  message: { fitWidth: true, bodyBorder: 2, titleEndInset: 26, clipHint: true },
  media: {
    wellBorder: 2, videoLabel: WIN55.text, track: WIN55.track, trackBorder: 2, volumeDither: false,
    fitPocketAudio: true, currentRow: WIN55.sel, currentInk: WIN55.hi, fullWidthHighlight: true,
  },
  catalog: {
    selectionInk: WIN55.hi, idleCursor: WIN55.cur, idleCursorInk: WIN55.text, trimColumn: true,
    markerInk: {
      // The darker inks work on both the white field and the gray idle cursor.
      regular: {
        up: '#444444', folder: WIN55.sel, app: '#773800', audio: '#005555',
        image: WIN55.green, video: '#800080', note: WIN55.text, other: '#484800',
      },
      selected: {
        up: WIN55.cur, folder: '#8888FF', app: '#FFB36B', audio: '#55FFFF',
        image: '#55FF55', video: '#FF66FF', note: WIN55.hi, other: WIN55.yellow,
      },
    },
    viewButton: 'standard', launcher: 'button', statusFill: WIN55.inset, statusBorder: 2, statusInk: WIN55.dim,
  },
  keyboard: { ink: WIN55.cov, appInk: WIN55.sel },
  markdown: { link: WIN55.blue, underlineTop: null, headingRule: 'line', code: WIN55.win, nextAction: WIN55.cur },
};

const THEMES = { default: [DEFAULT, DEFAULT_STYLE], 'win-55': [WIN55, WIN55_STYLE] };

export let C = DEFAULT;
export let style = DEFAULT_STYLE;

export function catalogMarkerInk(kind, rowInk = null, selected = false) {
  const palette = style.catalog.markerInk;
  return palette ? palette[selected ? 'selected' : 'regular'][kind] : rowInk || C[KIND[kind].color];
}
