import { clamp } from '../../../shared/math.js';
import { uiScale } from '../../world/rockSprite.js';
import { titleSlabBox, titleSlabDefaults } from '../../world/titleSlab.js';
import { audioPebbleBox, mouseLabelBox } from './hud/audioPebble.js';
import { livesRockBox } from './hud/livesRock.js';
import { pausePebbleBox } from './hud/pausePebble.js';
import { scoreStoneBox } from './hud/scoreStone.js';
import { CARD_DRAW_PAD, CARD_FRUIT_FRAC, CARD_HOVER_SCALE, type FruitEntity } from './types.js';

/*
 * Pure PC layout of the menu, pause and game-over screens. The engine places the cards with it,
 * the renderer places the title and the footer hint, and HostPage places the DOM plaque and the
 * game-over dock, so every layer agrees at any window size. Boxes are CSS px and include each
 * element's drawing-only margins (float, hover zoom, parallax), so "boxes apart" means "never
 * drawn over each other".
 */

export interface Box { left: number; top: number; right: number; bottom: number }

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The PC viewports the layout is verified at (tests/layout.test.ts). */
export const TARGET_VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [1024, 640],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
];

/** Vertical breathing room between stacked elements (CSS px). */
const GAP = 12;
/** The plaque hugs the cards from below by this much (CSS px, outside the card footprint). */
const PLAQUE_GAP = 8;
/**
 * Leaderboard plaque box at scale 1 (CSS px). Single source of truth: HostPage writes these into
 * the plaque's `--plaque-h` / `--plaque-max-w` (fixed height, capped width), so the DOM is exactly
 * the box the layout reserves.
 */
export const PLAQUE_H = 88;
export const PLAQUE_W = 380;
/** Air between the plaque and the footer hint (CSS px). */
const PLAQUE_FOOTER_GAP = 20;
/** Footer light hint: alphabetic baseline at this fraction of the height (renderer.drawFooterHint). */
export const FOOTER_Y_FRAC = 0.872;
/** Footer hint text size and glow (renderer.drawFooterHint draws with these). */
export const FOOTER_FONT_PX = 15;
export const FOOTER_GLOW_PX = 8;
/** The menu footer hint is drawn at most this wide (renderer scales it down if a font renders wider). */
export const FOOTER_MAX_W = 360;

/** Sensor Lab footer hint: its label is long, so it gets its own cap (the lab has no cards under it). */
export const LAB_HINT_MAX_W = 760;
export function labHintMaxW(w: number): number {
  return Math.min(LAB_HINT_MAX_W, w * 0.84);
}

/** Sensor Lab information line ("BERSAGLI COLPITI"): >= 14 px whatever the ui scale. */
export function labInfoPx(uiScale: number): number {
  return Math.max(14, Math.round(13 * uiScale));
}

/** Ink box of the footer hint (cap height + descenders + glow), from the renderer's own constants. */
export function footerHintBox(w: number, h: number): Box {
  const y = h * FOOTER_Y_FRAC;
  return {
    left: w / 2 - FOOTER_MAX_W / 2,
    right: w / 2 + FOOTER_MAX_W / 2,
    top: y - FOOTER_FONT_PX * 0.75 - FOOTER_GLOW_PX,
    bottom: y + FOOTER_FONT_PX * 0.25 + FOOTER_GLOW_PX,
  };
}
/** Card footprints stay above this fraction of the height: the geode rim teeth start just below. */
const RIM_SAFE_FRAC = 0.875;
/** Title slab float + parallax + tilt margin (CSS px). */
const TITLE_PAD = 9;
/** HUD fragment float + parallax + hover margin (CSS px). */
const HUD_PAD = 8;

/** Large screens grow the composition a little (≤ 1.2) instead of leaving small cards in the middle. */
function growth(w: number, h: number): number {
  return clamp(Math.min(w / 1920, h / 1080), 1, 1.2);
}

/** Never below 1: the plaque text stays ≥ 14 px; short screens shrink the cards instead. */
export function plaqueScale(w: number, h: number): number {
  return growth(w, h);
}

function pad(b: { x: number; y: number; w: number; h: number }, p: number): Box {
  return { left: b.x - p, top: b.y - p, right: b.x + b.w + p, bottom: b.y + b.h + p };
}

function pebbleBox(w: number, h: number): Box {
  return pad(pausePebbleBox(w, uiScale(w, h)), HUD_PAD);
}

/** Top-left audio pebble in its corner (padded like the gear pebble). */
function audioBox(w: number, h: number): Box {
  return pad(audioPebbleBox(w, uiScale(w, h), 'corner'), HUD_PAD);
}

/** The mouse-mode line under it (it floats with the pebble: same padding). */
function labelBox(w: number, h: number): Box {
  return pad(mouseLabelBox(w, uiScale(w, h)), HUD_PAD);
}

function union(a: Box, b: Box): Box {
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
}

/** Width-driven row (the pre-Task-10 rule): margins, gap and card width from the region width. */
export function computeRowLayoutInRegion(
  count: number,
  regionLeft: number,
  regionWidth: number,
  maxCardW: number,
  minCardW: number,
  preferredGap: number,
): { cardW: number; startX: number; stepX: number } {
  const safeMargins = Math.max(40, regionWidth * 0.08);
  const availableW = Math.max(280, regionWidth - safeMargins);
  const gap = Math.min(preferredGap, Math.max(14, availableW * 0.03));
  const cardW = clamp((availableW - gap * (count - 1)) / count, minCardW, maxCardW);
  const totalW = cardW * count + gap * (count - 1);
  const startX = regionLeft + (regionWidth - totalW) * 0.5 + cardW * 0.5;
  return { cardW, startX, stepX: cardW + gap };
}

export interface ClassicGameOverLayout {
  docked: boolean;
  cardW: number;
  startX: number;
  stepX: number;
  dockLeft: number;
  dockWidth: number;
}

/**
 * Computes a single balanced horizontal composition for the Classic game-over
 * screen: [RIGIOCA] [MENU]  [LEADERBOARD SLAB], keeping the leaderboard close
 * to the two cards instead of pinned to the far right edge of wide screens.
 */
export function computeClassicGameOverLayout(width: number, height?: number): ClassicGameOverLayout {
  const g = growth(width, height ?? Math.round((width * 9) / 16));
  if (width < 900) {
    const safeMargins = Math.max(40, width * 0.08);
    const availableW = Math.max(280, width - safeMargins);
    const gap = Math.min(32 * g, Math.max(14, availableW * 0.03));
    const cardW = clamp((availableW - gap) / 2, 170, 250 * g);
    const totalW = cardW * 2 + gap;
    const startX = (width - totalW) * 0.5 + cardW * 0.5;
    return {
      docked: false,
      cardW,
      startX,
      stepX: cardW + gap,
      dockLeft: 16,
      dockWidth: Math.max(280, width - 32),
    };
  }

  const dockWidth = Math.round(clamp(width * 0.255, 300, 368));
  const minRightMargin = 22;
  const maxDockLeft = width - dockWidth - minRightMargin;
  const groupGap = Math.round(clamp(width * 0.03, 28, 46));
  const cardGap = Math.round(32 * g);
  const safeMargin = Math.max(36, width * 0.05);
  const availForCards = Math.max(340, maxDockLeft - groupGap - safeMargin);
  const cardW = Math.round(clamp((availForCards - cardGap) / 2, 170, 250 * g));
  const cardsTotalW = cardW * 2 + cardGap;
  const centeredLeft = Math.round((width - cardsTotalW) * 0.5);
  const maxLeft = maxDockLeft - groupGap - cardsTotalW;
  const cardsLeft = Math.max(safeMargin, Math.min(centeredLeft, maxLeft));
  const cardsRight = cardsLeft + cardsTotalW;

  // Position the leaderboard dock roughly halfway between the cards/lives bar and the settings pebble
  const pebbleLeft = pebbleBox(width, height ?? Math.round((width * 9) / 16)).left;
  const idealDockLeft = Math.round((cardsRight + pebbleLeft) * 0.5 - dockWidth * 0.5);
  const dockLeft = Math.round(clamp(idealDockLeft, cardsRight + groupGap, maxDockLeft));

  return {
    docked: true,
    cardW,
    startX: cardsLeft + cardW * 0.5,
    stepX: cardW + cardGap,
    dockLeft,
    dockWidth,
  };
}

/** A row of cards as the engine places it (anchor = fruit / cavity centre). */
export interface RowLayout {
  count: number;
  cardW: number;
  /** Radius of the primary cards (secondary ones are scaled down by the engine). */
  radius: number;
  cy: number;
  startX: number;
  stepX: number;
  /** Union of the card footprints (hover zoom + float margin included). */
  cards: Box;
}

interface RowSpec {
  count: number;
  /** Width-driven placement before the height fit. */
  row: { cardW: number; startX: number; stepX: number };
  radius: (cardW: number) => number;
  cyPref: number;
  /** Footprint top / bottom limits. */
  top: number;
  bottom: number;
}

/** Card height for a width and radius (types.menuCardMetrics). */
function cardH(cardW: number, r: number): number {
  return Math.max(cardW * 1.3, r * 5.4);
}

function extents(cardW: number, r: number): { up: number; down: number } {
  const h = cardH(cardW, r);
  const s = 1 + CARD_HOVER_SCALE;
  return { up: h * CARD_FRUIT_FRAC * s + CARD_DRAW_PAD, down: h * (1 - CARD_FRUIT_FRAC) * s + CARD_DRAW_PAD };
}

/** Fit a row between `top` and `bottom`: keep the preferred centre when it fits, else shrink the cards. */
function fitRow(spec: RowSpec): RowLayout {
  const { count, row } = spec;
  const gap = row.stepX - row.cardW;
  const groupCx = row.startX + (row.stepX * (count - 1)) / 2;
  let cardW = row.cardW;
  const room = spec.bottom - spec.top;
  for (; cardW > 120; cardW -= 2) {
    const e = extents(cardW, spec.radius(cardW));
    if (e.up + e.down <= room) break;
  }
  const r = spec.radius(cardW);
  const { up, down } = extents(cardW, r);
  const lo = spec.top + up;
  const hi = spec.bottom - down;
  const cy = lo > hi ? lo : clamp(spec.cyPref, lo, hi);
  const stepX = cardW + gap;
  const startX = groupCx - (stepX * (count - 1)) / 2;
  const halfW = (cardW * (1 + CARD_HOVER_SCALE)) / 2 + CARD_DRAW_PAD;
  return {
    count,
    cardW,
    radius: r,
    cy,
    startX,
    stepX,
    cards: { left: startX - halfW, right: startX + stepX * (count - 1) + halfW, top: cy - up, bottom: cy + down },
  };
}

export interface MenuLayout extends RowLayout {
  title: Box;
  titleVw: number;
  titleMid: number;
  plaque: Box;
  plaqueTop: number;
  plaqueScale: number;
  footer: Box;
  footerY: number;
  pebble: Box;
  /** Top-left audio pebble and the mouse-mode label under it (always reserved: M never moves the cards). */
  audio: Box;
  mouseLabel: Box;
  topLeftReserve: Box;
}

/**
 * Home screen: title slab, three mode cards, the "Classifica" plaque hugging the cards from below,
 * the footer hint above the rim. Short screens shrink the cards to fit; wide ones never stretch them.
 */
export function computeMenuLayout(w: number, h: number): MenuLayout {
  const g = growth(w, h);
  const pebble = pebbleBox(w, h);
  const audio = audioBox(w, h);
  const mouseLabel = labelBox(w, h);
  const tl = union(audio, mouseLabel);

  // title: centred between the corner reserves (audio pebble + label top-left, settings pebble top-right)
  const d = titleSlabDefaults(w, h);
  const titleVw = Math.min(d.vw, w - 2 * (Math.max(tl.right, w - pebble.left) + GAP));
  const tb = titleSlabBox(titleVw, d.titleMid);
  const title: Box = {
    left: w / 2 - titleVw / 2 - TITLE_PAD,
    right: w / 2 + titleVw / 2 + TITLE_PAD,
    top: tb.cy - tb.h / 2 - TITLE_PAD,
    bottom: tb.cy + tb.h / 2 + TITLE_PAD,
  };

  const footerY = h * FOOTER_Y_FRAC;
  const footer = footerHintBox(w, h);
  const ps = plaqueScale(w, h);
  const plaqueH = PLAQUE_H * ps;

  const minDim = Math.min(w, h);
  const fit = fitRow({
    count: 3,
    row: computeRowLayoutInRegion(3, 0, w, 272 * g, 184, 34 * g),
    radius: (cw) => clamp(Math.min(minDim * 0.06, cw * 0.22), 32, 50 * g),
    cyPref: h * 0.475,
    top: Math.max(title.bottom, pebble.bottom, tl.bottom) + GAP,
    bottom: footer.top - PLAQUE_FOOTER_GAP - plaqueH - PLAQUE_GAP,
  });
  const plaqueTop = fit.cards.bottom + PLAQUE_GAP;
  return {
    ...fit,
    title,
    titleVw,
    titleMid: d.titleMid,
    plaque: { left: w / 2 - (PLAQUE_W * ps) / 2, right: w / 2 + (PLAQUE_W * ps) / 2, top: plaqueTop, bottom: plaqueTop + plaqueH },
    plaqueTop,
    plaqueScale: ps,
    footer,
    footerY,
    pebble,
    audio,
    mouseLabel,
    topLeftReserve: tl,
  };
}

export interface PauseLayout extends RowLayout {
  /** Score stone, lives slab, settings pebble, audio pebble beside the score stone (padded). */
  hud: Box[];
}

/** Pause: RIPRENDI / MENU under the in-play HUD, above the rim. */
export function computePauseLayout(w: number, h: number): PauseLayout {
  const g = growth(w, h);
  const ui = uiScale(w, h);
  const hud = [
    pad(scoreStoneBox(w, ui), HUD_PAD),
    pad(livesRockBox(w, ui), HUD_PAD),
    pebbleBox(w, h),
    pad(audioPebbleBox(w, ui, 'score'), HUD_PAD),
  ];
  const minDim = Math.min(w, h);
  const fit = fitRow({
    count: 2,
    row: computeRowLayoutInRegion(2, 0, w, 250 * g, 170, 32 * g),
    radius: (cw) => clamp(Math.min(minDim * 0.054, cw * 0.22), 30, 44 * g),
    cyPref: h * 0.5,
    top: Math.max(...hud.map((b) => b.bottom)) + GAP,
    bottom: h * RIM_SAFE_FRAC,
  });
  return { ...fit, hud };
}

/** Right-docked Classic leaderboard (null below 900 px: the modal is used). Same reserve as the engine. */
export function gameOverDock(w: number, h: number): Box | null {
  const L = computeClassicGameOverLayout(w, h);
  if (!L.docked) return null;
  const left = L.dockLeft;
  const right = left + L.dockWidth;
  const pebble = pebbleBox(w, h);
  const top = pebble.left < right ? Math.max(90, pebble.bottom + GAP) : 90;
  return { left, right, top, bottom: h - 44 };
}

export interface GameOverLayout extends RowLayout {
  dock: Box | null;
  pebble: Box;
  audio: Box;
  mouseLabel: Box;
}

/** Game over: RIGIOCA / MENU (+ the docked leaderboard in Classic). */
export function computeGameOverLayout(w: number, h: number, classic: boolean): GameOverLayout {
  const g = growth(w, h);
  const pebble = pebbleBox(w, h);
  const audio = audioBox(w, h);
  const mouseLabel = labelBox(w, h);
  const minDim = Math.min(w, h);
  const fit = fitRow({
    count: 2,
    row: classic ? computeClassicGameOverLayout(w, h) : computeRowLayoutInRegion(2, 0, w, 250 * g, 170, 32 * g),
    radius: (cw) => clamp(Math.min(minDim * 0.054, cw * 0.22), 30, 44 * g),
    cyPref: h * 0.5,
    top: Math.max(pebble.bottom, audio.bottom, mouseLabel.bottom, h * 0.08) + GAP,
    bottom: h * RIM_SAFE_FRAC,
  });
  return { ...fit, dock: classic ? gameOverDock(w, h) : null, pebble, audio, mouseLabel };
}

/* ------------------------------------------------------------------ */
/* QR landing (spec §4.9)                                              */
/* ------------------------------------------------------------------ */

/** The plate's light quiet zone: at least this many modules and never under 18 px (spec). */
export const LANDING_QUIET_MODULES = 4;
export const LANDING_QUIET_MIN_PX = 18;
/** The plate's thin lit bevel (CSS px, inside the plate box, outside the quiet zone). */
export const LANDING_BEVEL_PX = 2;
/** The floating stone around the plate: StoneSlab jag / thickness / superellipse exponent. */
export const LANDING_SLAB_JAG = 0.03;
export const LANDING_SLAB_THICK = 12;
export const LANDING_SLAB_EXP = 0.18;
/** Largest QR side at scale 1 (CSS px; grows with large screens). */
const LANDING_QR_MAX = 264;
/** Module count assumed before the controller URL exists (a typical room URL is 33). */
export const LANDING_DEFAULT_MODULES = 33;
/** Content half-size over the rock outline half-size: the plate's corners stay on the squarish stone. */
const LANDING_FILL = 0.92;
/** The slab floats ±3 px (translation only): reserve this much around it. */
const LANDING_FLOAT_PAD = 5;

export interface QrFit {
  /** CSS px per module (integer: every module is drawn the same size). */
  ppm: number;
  /** QR side = modules × ppm. */
  qrPx: number;
  /** Light quiet zone on each side: max(4 modules, 18 px). */
  quietPx: number;
  /** qrPx + 2 × quietPx: the light area of the plate inside its bevel. */
  innerPx: number;
}

/**
 * The largest integer px-per-module whose QR plus its quiet zone fits in `slotPx` and whose QR side
 * stays ≤ `maxQrPx`. Never below 1 px/module (the layout test guarantees the slots are larger). Pure.
 */
export function fitQrToSlot(slotPx: number, modules: number, maxQrPx: number): QrFit {
  const inner = (ppm: number) => modules * ppm + 2 * Math.max(LANDING_QUIET_MIN_PX, LANDING_QUIET_MODULES * ppm);
  let ppm = 1;
  while (inner(ppm + 1) <= slotPx && modules * (ppm + 1) <= maxQrPx) ppm++;
  const quietPx = Math.max(LANDING_QUIET_MIN_PX, LANDING_QUIET_MODULES * ppm);
  return { ppm, qrPx: modules * ppm, quietPx, innerPx: modules * ppm + 2 * quietPx };
}

/** The rock outline StoneSlab draws for a `vw` × `vh` box (same arithmetic as StoneSlab.tsx). Pure. */
export function stoneSlabOutline(vw: number, vh: number, jag: number, thickness: number): { cx: number; cy: number; w: number; h: number } {
  const pad = 4;
  const oh = Math.max(12, vh - thickness - pad * 2);
  const ow = Math.max(12, vw - pad * 2);
  return { cx: vw / 2, cy: pad + oh / 2, w: ow / (1 + jag), h: oh / (1 + jag) };
}

export interface LandingLayout {
  /** The menu's own title slab box: landing and menu share one title, it never jumps. */
  title: Box;
  titleVw: number;
  titleMid: number;
  instruction: Box;
  instructionPx: number;
  /** DOM box of the floating stone (its float margin is outside this box). */
  slab: Box;
  /** The quartz plate (bevel + quiet zone + QR), absolute CSS px. */
  plate: Box;
  qr: QrFit;
  /** Engraved connection line on the stone under the plate. */
  status: Box;
  statusPx: number;
  mouse: Box;
  mousePx: number;
}

/**
 * QR landing, one centred column at every PC size (like the menu): the menu's title slab, the
 * instruction line, the floating stone with the quartz plate and the status line, then the small
 * "Gioca con il Mouse" pebble. The QR takes the largest integer px/module that fits (short screens
 * shrink it and the gaps); spare height puts the group a little above the middle of the band.
 */
export function computeLandingLayout(w: number, h: number, modules: number = LANDING_DEFAULT_MODULES): LandingLayout {
  const s = growth(w, h);
  const menu = computeMenuLayout(w, h);
  const gapMin = Math.round(8 * s);
  const gapPref = Math.round(16 * s);
  const instructionPx = Math.round(16 * s);
  const instrH = Math.round(instructionPx * 1.5);
  const statusPx = Math.round(14 * s);
  const statusH = Math.round(statusPx * 1.6);
  const innerGap = Math.round(6 * s);
  const mousePx = Math.round(14 * s);
  const mouseH = Math.round(44 * s);
  const mouseW = Math.round(244 * s);
  const k = (1 + LANDING_SLAB_JAG) / (1 - LANDING_SLAB_JAG) / LANDING_FILL;
  const slabChrome = 8 + LANDING_SLAB_THICK;

  const top0 = menu.title.bottom;
  const bottom = h * RIM_SAFE_FRAC;
  const avail = bottom - top0;
  const fixedMin = instrH + mouseH + 2 * LANDING_FLOAT_PAD + 3 * gapMin;
  const chMax = (avail - fixedMin - slabChrome) / k;
  const qr = fitQrToSlot(Math.floor(chMax - innerGap - statusH - 2 * LANDING_BEVEL_PX), modules, LANDING_QR_MAX * s);

  const plateSide = qr.innerPx + 2 * LANDING_BEVEL_PX;
  const cw = plateSide;
  const ch = plateSide + innerGap + statusH;
  const sw = Math.ceil(8 + cw * k);
  const sh = Math.ceil(slabChrome + ch * k);
  const rest = instrH + 2 * LANDING_FLOAT_PAD + sh + mouseH;
  const gap = clamp(Math.floor((avail - rest) / 3), gapMin, gapPref);
  const spare = Math.max(0, avail - rest - 3 * gap);
  const y0 = Math.round(top0 + gap + spare * 0.4);
  const cx = w / 2;

  const instrW = Math.min(w - 32, Math.round(560 * s));
  const instruction: Box = { left: cx - instrW / 2, right: cx + instrW / 2, top: y0, bottom: y0 + instrH };
  const slabLeft = Math.round(cx - sw / 2);
  const slabTop = instruction.bottom + gap + LANDING_FLOAT_PAD;
  const slab: Box = { left: slabLeft, right: slabLeft + sw, top: slabTop, bottom: slabTop + sh };
  // content centred on the rock outline (not on the box: the extruded thickness hangs below)
  const o = stoneSlabOutline(sw, sh, LANDING_SLAB_JAG, LANDING_SLAB_THICK);
  const contentTop = Math.round(slab.top + o.cy - ch / 2);
  const plateLeft = Math.round(slab.left + o.cx - cw / 2);
  const plate: Box = { left: plateLeft, right: plateLeft + plateSide, top: contentTop, bottom: contentTop + plateSide };
  const status: Box = { left: plate.left, right: plate.right, top: plate.bottom + innerGap, bottom: plate.bottom + innerGap + statusH };
  const mouseTop = slab.bottom + LANDING_FLOAT_PAD + gap;
  const mouse: Box = { left: cx - mouseW / 2, right: cx + mouseW / 2, top: mouseTop, bottom: mouseTop + mouseH };
  return {
    title: menu.title,
    titleVw: menu.titleVw,
    titleMid: menu.titleMid,
    instruction,
    instructionPx,
    slab,
    plate,
    qr,
    status,
    statusPx,
    mouse,
    mousePx,
  };
}

/**
 * Resize without re-creating the cards: when `next` holds the same actions as `prev`, the existing
 * entities keep id, spawn time (no replayed rise-in), spin and hover and only take the new layout
 * (position, radius, card width). Otherwise the screen really changed: `next` as is.
 */
export function relayoutCards(prev: FruitEntity[], next: FruitEntity[]): FruitEntity[] {
  if (prev.length !== next.length) return next;
  const byAction = new Map<string, FruitEntity>();
  for (const e of prev) {
    if (!e.menuAction || byAction.has(e.menuAction)) return next;
    byAction.set(e.menuAction, e);
  }
  for (const n of next) if (!n.menuAction || !byAction.has(n.menuAction)) return next;
  return next.map((n) => {
    const e = byAction.get(n.menuAction!)!;
    e.x = n.x;
    e.y = n.y;
    e.anchorX = n.anchorX;
    e.anchorY = n.anchorY;
    e.radius = n.radius;
    e.menuCardWidth = n.menuCardWidth;
    // labels may change on a refresh (a new record badge); same text = same cached label bake
    e.menuTitle = n.menuTitle;
    e.menuSubtitle = n.menuSubtitle;
    e.menuBadge = n.menuBadge;
    return e;
  });
}
