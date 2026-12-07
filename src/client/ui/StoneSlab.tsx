import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FILL_LIGHT, KEY_LIGHT, STONE_BASE } from '../world/palette.js';
import { mulberry32 } from '../world/random.js';
import type { Vec2 } from '../world/rockShape.js';
import { basaltTexture } from '../world/rockSprite.js';

let cachedBasaltDataUrl: string | null = null;
function getBasaltDataUrl(): string {
  if (cachedBasaltDataUrl !== null) return cachedBasaltDataUrl;
  if (typeof document === 'undefined') return '';
  cachedBasaltDataUrl = basaltTexture(256, 0x6eb5).toDataURL('image/png');
  return cachedBasaltDataUrl;
}

function ptsToAttr(pts: Vec2[]): string {
  return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/**
 * Generates a chiseled rectangular basalt slab outline: traces a gently
 * chamfered rectangle and applies deterministic rocky jitter along every edge
 * so corners stay full and never clip header/footer UI text.
 */
function chiseledSlabOutline(
  x0: number,
  y0: number,
  w: number,
  h: number,
  seed: number,
  jagPx: number,
  chamfer: number,
): Vec2[] {
  const rng = mulberry32(seed);
  const c = Math.min(chamfer, w * 0.14, h * 0.14);
  const x1 = x0 + w;
  const y1 = y0 + h;

  // 8 corner vertices of the chamfered rectangle, clockwise
  const corners: Vec2[] = [
    [x0 + c, y0],
    [x1 - c, y0],
    [x1, y0 + c],
    [x1, y1 - c],
    [x1 - c, y1],
    [x0 + c, y1],
    [x0, y1 - c],
    [x0, y0 + c],
  ];

  const out: Vec2[] = [];
  for (let e = 0; e < corners.length; e++) {
    const a = corners[e];
    const b = corners[(e + 1) % corners.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;

    // Outward normal for clockwise polygon in screen coords (+Y down)
    const nx = dy / len;
    const ny = -dx / len;
    const tx = dx / len;
    const ty = dy / len;

    // Short corner chamfers get 1 segment; long edges get chiseled facets every ~44px
    const steps = len < c * 2.2 ? 1 : Math.max(3, Math.min(11, Math.round(len / 46)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const isCorner = s === 0;
      const nAmp = isCorner ? jagPx * 0.55 : jagPx;
      const nOff = (rng() - 0.5) * 2 * nAmp;
      const tOff = isCorner ? 0 : (rng() - 0.5) * Math.min(8, (len / steps) * 0.28);
      out.push([
        a[0] + dx * t + nx * nOff + tx * tOff,
        a[1] + dy * t + ny * nOff + ty * tOff,
      ]);
    }
  }
  return out;
}

interface StoneSlabBackdropProps {
  seed: number;
  thickness?: number;
  jagPx?: number;
  chamfer?: number;
  bevelInset?: number;
  className?: string;
}

/**
 * Procedural chiseled basalt stone slab SVG backdrop that matches the canvas
 * rockSprite aesthetic (jagged chiseled stone perimeter, extruded underside
 * catching purple geode fill light, speckled basalt grain, key-light rim, and
 * subtle inner facet bevels). Automatically tracks its container's size.
 */
export function StoneSlabBackdrop({
  seed,
  thickness = 12,
  jagPx = 4.5,
  chamfer = 12,
  bevelInset = 8,
  className,
}: StoneSlabBackdropProps) {
  const uid = useId().replace(/:/g, '');
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const grainUrl = useMemo(() => getBasaltDataUrl(), []);

  const geom = useMemo(() => {
    const { w, h } = size;
    if (w < 24 || h < 24) return null;

    // Leave outer margin so jagged peaks + extruded bottom never clip.
    const padX = Math.ceil(jagPx) + 3;
    const padTop = Math.ceil(jagPx) + 3;
    const padBottom = Math.ceil(jagPx) + thickness + 3;

    const rockW = Math.max(16, w - padX * 2);
    const rockH = Math.max(16, h - padTop - padBottom);
    const cx = w / 2;
    const cy = padTop + rockH / 2;

    const top = chiseledSlabOutline(padX, padTop, rockW, rockH, seed, jagPx, chamfer);
    const side: Vec2[] = top.map(([x, y]) => [x, y + thickness]);

    // Inner chiseled bevel polygon (inset uniformly along local inward normal)
    const inner: Vec2[] = top.map(([x, y], i) => {
      const prev = top[(i - 1 + top.length) % top.length];
      const next = top[(i + 1) % top.length];
      // Average inward normal of adjacent edges
      const e1x = x - prev[0];
      const e1y = y - prev[1];
      const l1 = Math.hypot(e1x, e1y) || 1;
      const e2x = next[0] - x;
      const e2y = next[1] - y;
      const l2 = Math.hypot(e2x, e2y) || 1;
      // Inward normal for clockwise polygon in screen coords is (-dy, dx)
      const inx = (-e1y / l1 - e2y / l2) * 0.5;
      const iny = (e1x / l1 + e2x / l2) * 0.5;
      const il = Math.hypot(inx, iny) || 1;
      return [x + (inx / il) * bevelInset, y + (iny / il) * bevelInset];
    });

    // Side quads for extruded basalt edge
    const sideQuads = top.map((p, i) => {
      const j = (i + 1) % top.length;
      return ptsToAttr([p, top[j], side[j], side[i]]);
    });

    // Subtle facet connector ridges between outer and inner bevel
    const ridges: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const stride = Math.max(3, Math.floor(top.length / 10));
    for (let i = 0; i < top.length; i += stride) {
      ridges.push({
        x1: top[i][0],
        y1: top[i][1],
        x2: inner[i][0],
        y2: inner[i][1],
      });
    }

    return {
      w,
      h,
      cx,
      cy,
      topAttr: ptsToAttr(top),
      sideAttr: ptsToAttr(side),
      innerAttr: ptsToAttr(inner),
      sideQuads,
      ridges,
    };
  }, [size, seed, thickness, jagPx, chamfer, bevelInset]);

  const clipId = `stone-clip-${uid}`;
  const sideGradId = `stone-side-${uid}`;
  const vigGradId = `stone-vig-${uid}`;
  const fillGradId = `stone-fill-${uid}`;
  const keyGradId = `stone-key-${uid}`;
  const bevelGradId = `stone-bevel-${uid}`;
  const grainPatId = `stone-grain-${uid}`;

  return (
    <div ref={hostRef} className={`stone-slab-bg ${className ?? ''}`} aria-hidden="true">
      {geom && (
        <svg
          className="stone-slab-svg"
          width={geom.w}
          height={geom.h}
          viewBox={`0 0 ${geom.w} ${geom.h}`}
          preserveAspectRatio="none"
        >
          <defs>
            <clipPath id={clipId}>
              <polygon points={geom.topAttr} />
            </clipPath>

            <linearGradient id={sideGradId} x1="0" y1="0.35" x2="0" y2="1">
              <stop offset="0%" stopColor="#0b0910" />
              <stop offset="55%" stopColor="#1d152a" />
              <stop offset="100%" stopColor="#4c38a3" />
            </linearGradient>

            <radialGradient id={vigGradId} cx="0.28" cy="0.14" r="0.95">
              <stop offset="0%" stopColor="rgba(223, 232, 255, 0.05)" />
              <stop offset="55%" stopColor="rgba(0, 0, 0, 0.14)" />
              <stop offset="100%" stopColor="rgba(0, 0, 0, 0.62)" />
            </radialGradient>

            <linearGradient id={fillGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="58%" stopColor={FILL_LIGHT} stopOpacity="0" />
              <stop offset="100%" stopColor={FILL_LIGHT} stopOpacity="0.2" />
            </linearGradient>

            <linearGradient id={keyGradId} x1="0" y1="0" x2="0.8" y2="1">
              <stop offset="0%" stopColor={KEY_LIGHT} stopOpacity="0.65" />
              <stop offset="42%" stopColor={KEY_LIGHT} stopOpacity="0.18" />
              <stop offset="100%" stopColor={FILL_LIGHT} stopOpacity="0.26" />
            </linearGradient>

            <linearGradient id={bevelGradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={KEY_LIGHT} stopOpacity="0.22" />
              <stop offset="55%" stopColor={KEY_LIGHT} stopOpacity="0.06" />
              <stop offset="100%" stopColor={FILL_LIGHT} stopOpacity="0.16" />
            </linearGradient>

            {grainUrl && (
              <pattern
                id={grainPatId}
                width="256"
                height="256"
                patternUnits="userSpaceOnUse"
              >
                <image href={grainUrl} width="256" height="256" />
              </pattern>
            )}
          </defs>

          {/* 1. Extruded basalt side walls */}
          <g fill={`url(#${sideGradId})`} stroke={`url(#${sideGradId})`} strokeWidth="0.7" strokeLinejoin="round">
            {geom.sideQuads.map((pts, i) => (
              <polygon key={i} points={pts} />
            ))}
          </g>

          {/* 2. Geode violet underside rim glow */}
          <polygon
            points={geom.sideAttr}
            fill="none"
            stroke="rgba(155, 120, 255, 0.48)"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />

          {/* 3. Top basalt slab face (clipped) */}
          <g clipPath={`url(#${clipId})`}>
            <rect x="0" y="0" width={geom.w} height={geom.h} fill={STONE_BASE} />
            {grainUrl && (
              <rect
                x="0"
                y="0"
                width={geom.w}
                height={geom.h}
                fill={`url(#${grainPatId})`}
                opacity="0.45"
                style={{ mixBlendMode: 'screen' }}
              />
            )}
            <rect x="0" y="0" width={geom.w} height={geom.h} fill={`url(#${vigGradId})`} />
            <rect x="0" y="0" width={geom.w} height={geom.h} fill={`url(#${fillGradId})`} />

            {/* Subtle chiseled inner facet bevel */}
            <polygon
              points={geom.innerAttr}
              fill="none"
              stroke={`url(#${bevelGradId})`}
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
            {geom.ridges.map((r, i) => (
              <line
                key={i}
                x1={r.x1}
                y1={r.y1}
                x2={r.x2}
                y2={r.y2}
                stroke="rgba(223, 232, 255, 0.12)"
                strokeWidth="0.8"
              />
            ))}
          </g>

          {/* 4. Crisp top-left key-light outer rim */}
          <polygon
            points={geom.topAttr}
            fill="none"
            stroke={`url(#${keyGradId})`}
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}
