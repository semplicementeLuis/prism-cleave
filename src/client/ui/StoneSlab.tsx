import { useEffect, useRef, type RefObject } from 'react';
import { roughOutline, type Vec2 } from '../world/rockShape.js';
import { deviceRatio, renderRockSprite } from '../world/rockSprite.js';
import { SETTLE_MS } from '../world/spriteCache.js';

export interface RockContourOptions {
  /** Must match the StoneSlab jag prop. */
  jag?: number;
  /** Must match the StoneSlab thickness prop. */
  thickness?: number;
  /** Minimum total horizontal breathing room inside the etched groove (px). */
  grooveGap?: number;
  /** Upper width cap so rows never feel overly wide in the middle of the slab (px). */
  maxWidth?: number;
}

/**
 * Returns true if the viewport point `(clientX, clientY)` falls inside the
 * superellipse rock silhouette of `tablet`, false if it hits the transparent
 * outer corners outside the tapered stone border.
 */
export function isPointInsideStoneSlab(
  tablet: HTMLElement | null,
  clientX: number,
  clientY: number,
  options: Pick<RockContourOptions, 'jag' | 'thickness'> = {},
): boolean {
  if (!tablet) return false;
  const { jag = 0.028, thickness = 14 } = options;
  const rect = tablet.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < 0 || x > rect.width || y < 0 || y > rect.height) return false;

  const pad = 4;
  const oh = Math.max(12, rect.height - thickness - pad * 2);
  const ow = Math.max(12, rect.width - pad * 2);
  const rx = ow / (1 + jag) / 2;
  const ry = oh / (1 + jag) / 2;
  const cx = rect.width / 2;
  const cy = pad + oh / 2;

  const nx = Math.abs(x - cx) / rx;
  const ny = Math.abs(y - cy) / ry;
  if (nx > 1 || ny > 1) return false;
  return Math.pow(nx, 2 / 0.45) + Math.pow(ny, 2 / 0.7) <= 1.04;
}

/**
 * Dynamically fits `[data-rock-fit]` children inside a `.stone-tablet` to follow
 * the exact superellipse contour of `roughOutline` — narrower near the tapered top
 * and bottom, wider through the belly, while staying below `maxWidth`.
 */
export function useRockContourLayout(
  tabletRef: RefObject<HTMLElement | null>,
  scrollRef: RefObject<HTMLElement | null>,
  deps: readonly unknown[],
  options: RockContourOptions = {},
): void {
  const { jag = 0.026, thickness = 13, grooveGap = 28, maxWidth = 304 } = options;

  useEffect(() => {
    const tablet = tabletRef.current;
    if (!tablet) return;

    let rafId = 0;

    const update = () => {
      rafId = 0;
      const tabletRect = tablet.getBoundingClientRect();
      const vw = tabletRect.width;
      const vh = tabletRect.height;
      if (vw < 40 || vh < 40) return;

      const pad = 4;
      const oh = Math.max(12, vh - thickness - pad * 2);
      const ow = Math.max(12, vw - pad * 2);
      const outlineW = ow / (1 + jag);
      const outlineH = oh / (1 + jag);
      const cy = pad + oh / 2;
      const grooveInset = Math.min(14, Math.max(8, Math.min(vw, vh) * 0.035));
      const innerW = Math.max(8, outlineW - grooveInset * 2);
      const innerH = Math.max(8, outlineH - grooveInset * 2);
      const capW = Math.min(maxWidth, innerW - grooveGap);

      const items = tablet.querySelectorAll<HTMLElement>('[data-rock-fit]');
      items.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.height === 0) return;
        // Sample the narrower of top/bottom edges so corners never touch the tapered groove
        const yTop = r.top - tabletRect.top;
        const yBot = r.bottom - tabletRect.top;
        const u = Math.min(
          0.94,
          Math.max(Math.abs(yTop - cy), Math.abs(yBot - cy)) / (innerH / 2),
        );
        const widthFactor = Math.pow(Math.max(0.06, 1 - Math.pow(u, 2 / 0.7)), 0.45 / 2);
        const contourW = innerW * widthFactor - grooveGap;
        const targetW = Math.max(150, Math.min(capW, contourW));
        el.style.width = `${Math.round(targetW)}px`;
      });
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(update);
    };

    update();

    const ro = new ResizeObserver(schedule);
    ro.observe(tablet);

    const scroller = scrollRef.current;
    if (scroller) scroller.addEventListener('scroll', schedule, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      if (scroller) scroller.removeEventListener('scroll', schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jag, thickness, grooveGap, maxWidth, ...deps]);
}

export interface StoneSlabProps {
  /** Deterministic PRNG seed for the rough rock silhouette. */
  seed: number;
  /** Edge jaggedness (e.g. 0.03–0.06). */
  jag?: number;
  /** Number of vertices around the rock perimeter. */
  points?: number;
  /** Extruded 3D stone thickness at the bottom edge (CSS px). */
  thickness?: number;
  /** Draw a subtle engraved inner hairline following the stone contour. */
  etchedBorder?: boolean;
  /** Optional subtle lavender mineral vein. */
  vein?: boolean;
  /** Top-face base colour (default: the shared basalt STONE_BASE). */
  base?: string;
  /** Optional 1 px light hairline along the top-face contour (CSS colour). */
  hairline?: string;
  /** Superellipse exponents of the silhouette (default 0.45 / 0.7); smaller = squarer, for tall panels. */
  ex?: number;
  ey?: number;
  className?: string;
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

/**
 * Procedural dark basalt slab background rendered with the exact same `renderRockSprite`
 * pipeline used by the floating title slab, geode cards, and HUD stones.
 */
export function StoneSlab({
  seed,
  jag = 0.032,
  points = 44,
  thickness = 12,
  etchedBorder = false,
  vein = false,
  base,
  hairline,
  ex,
  ey,
  className = '',
}: StoneSlabProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const draw = (w: number, h: number) => {
      const vw = Math.round(w);
      const vh = Math.round(h);
      if (vw < 16 || vh < 16) return;

      const dpr = deviceRatio();
      const pad = 4;
      const oh = Math.max(12, vh - thickness - pad * 2);
      const ow = Math.max(12, vw - pad * 2);
      const outline = {
        cx: vw / 2,
        cy: pad + oh / 2,
        w: ow / (1 + jag),
        h: oh / (1 + jag),
        seed,
        jag,
        points,
        ex,
        ey,
      };

      const sprite = renderRockSprite({ vw, vh, thickness, outline, vein, base }, dpr);
      canvas.width = sprite.canvas.width;
      canvas.height = sprite.canvas.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(sprite.canvas, 0, 0);

      if (hairline) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.lineJoin = 'round';
        tracePoly(ctx, roughOutline(outline));
        ctx.strokeStyle = hairline;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      if (etchedBorder) {
        const inset = Math.min(14, Math.max(8, Math.min(vw, vh) * 0.035));
        const innerPts = roughOutline({
          ...outline,
          w: Math.max(8, outline.w - inset * 2),
          h: Math.max(8, outline.h - inset * 2),
          jag: jag * 0.65,
        });
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.lineJoin = 'round';
        // Lower-right lit lip of the carved groove
        ctx.save();
        ctx.translate(0.7, 0.8);
        tracePoly(ctx, innerPts);
        ctx.strokeStyle = 'rgba(224, 232, 255, 0.13)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        // Dark chiseled groove
        tracePoly(ctx, innerPts);
        ctx.strokeStyle = 'rgba(4, 3, 8, 0.62)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      }
    };

    // First paint is immediate; later sizes are re-baked only once they have held for SETTLE_MS
    // (a resize drag fires the observer every frame). Meanwhile CSS stretches the old canvas.
    let drawnKey = '';
    let timer = 0;
    const drawIfChanged = (w: number, h: number) => {
      const key = `${Math.round(w)}x${Math.round(h)}@${deviceRatio()}`;
      if (key === drawnKey) return;
      drawnKey = key;
      draw(w, h);
    };
    // the layout box (offset size): untransformed, so a CSS scale (plaque) never changes the bake
    const drawParent = () => drawIfChanged(parent.offsetWidth, parent.offsetHeight);
    drawParent();

    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(drawParent, SETTLE_MS);
    });
    observer.observe(parent);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [seed, jag, points, thickness, etchedBorder, vein, base, hairline, ex, ey]);

  return <canvas ref={canvasRef} className={`stone-slab-canvas ${className}`.trim()} aria-hidden="true" />;
}
