import { buildGemGeometry, rgba, shadeHex } from './gemMath.js';

export function polygon(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
  ctx.closePath();
}

/** Faceted brilliant-cut gem, same geometry as the DOM <Gem/>. The one canvas gem implementation. */
export function drawCutGem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  opts: { glow?: number; alpha?: number; sparkle?: number; sides?: number } = {},
): void {
  const geo = buildGemGeometry(cx, cy, r, opts.sides ?? 8, 0.5);
  ctx.save();
  ctx.globalAlpha *= opts.alpha ?? 1;

  if (opts.glow && opts.glow > 0) {
    ctx.shadowColor = rgba(color, 0.85);
    ctx.shadowBlur = opts.glow;
  }
  polygon(ctx, geo.outer);
  ctx.fillStyle = shadeHex(color, -0.35);
  ctx.fill();
  ctx.shadowBlur = 0;

  for (const f of geo.facets) {
    polygon(ctx, f.points);
    ctx.fillStyle = shadeHex(color, f.shade);
    ctx.fill();
  }

  const tg = ctx.createLinearGradient(cx - r * 0.4, cy - r * 0.5, cx + r * 0.4, cy + r * 0.5);
  tg.addColorStop(0, shadeHex(color, 0.62));
  tg.addColorStop(0.5, shadeHex(color, 0.12));
  tg.addColorStop(1, shadeHex(color, -0.28));
  polygon(ctx, geo.table);
  ctx.fillStyle = tg;
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.lineWidth = Math.max(0.5, r * 0.022);
  ctx.lineJoin = 'round';
  for (const f of geo.facets) {
    polygon(ctx, f.points);
    ctx.stroke();
  }
  polygon(ctx, geo.outer);
  ctx.strokeStyle = shadeHex(color, 0.55);
  ctx.lineWidth = Math.max(0.8, r * 0.035);
  ctx.stroke();

  const sp = opts.sparkle ?? 0.85;
  if (sp > 0.02) {
    const sx = cx - r * 0.3;
    const sy = cy - r * 0.32;
    const s = r * 0.22 * (0.6 + sp * 0.6);
    ctx.globalAlpha *= Math.min(1, sp);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(sx, sy - s);
    ctx.lineTo(sx + s * 0.22, sy - s * 0.22);
    ctx.lineTo(sx + s, sy);
    ctx.lineTo(sx + s * 0.22, sy + s * 0.22);
    ctx.lineTo(sx, sy + s);
    ctx.lineTo(sx - s * 0.22, sy + s * 0.22);
    ctx.lineTo(sx - s, sy);
    ctx.lineTo(sx - s * 0.22, sy - s * 0.22);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
