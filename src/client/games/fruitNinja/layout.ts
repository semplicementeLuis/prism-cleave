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
export function computeClassicGameOverLayout(width: number): ClassicGameOverLayout {
  if (width < 900) {
    const safeMargins = Math.max(40, width * 0.08);
    const availableW = Math.max(280, width - safeMargins);
    const gap = Math.min(32, Math.max(14, availableW * 0.03));
    const cardW = clamp((availableW - gap) / 2, 165, 250);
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
  const groupGap = Math.round(clamp(width * 0.03, 28, 46));
  const cardGap = Math.round(clamp(width * 0.022, 18, 30));
  const safeMargin = Math.max(36, width * 0.05);
  const availForCards = Math.max(340, width - safeMargin * 2 - dockWidth - groupGap);
  const cardW = Math.round(clamp((availForCards - cardGap) / 2, 165, 240));
  const cardsTotalW = cardW * 2 + cardGap;
  const groupTotalW = cardsTotalW + groupGap + dockWidth;
  const groupLeft = Math.round((width - groupTotalW) * 0.5);

  return {
    docked: true,
    cardW,
    startX: groupLeft + cardW * 0.5,
    stepX: cardW + cardGap,
    dockLeft: groupLeft + cardsTotalW + groupGap,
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
  const L = computeClassicGameOverLayout(w);
  if (!L.docked) return null;
  const left = Math.min(w - L.dockWidth - 22, Math.max(L.dockLeft, Math.round(w * 0.66)));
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
    row: classic ? computeClassicGameOverLayout(w) : computeRowLayoutInRegion(2, 0, w, 250 * g, 165, 32 * g),
    radius: (cw) => clamp(Math.min(minDim * 0.056, cw * 0.22), 30, 46 * (classic ? 1 : g)),
    cyPref: h * 0.52,
    top: Math.max(pebble.bottom, audio.bottom, mouseLabel.bottom, h * 0.08) + GAP,
    bottom: h * RIM_SAFE_FRAC,
  });
  return { ...fit, dock: classic ? gameOverDock(w, h) : null, pebble, audio, mouseLabel };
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
