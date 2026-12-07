/**
 * Shared faceted-gem geometry used by both the Canvas HUD (lives, cards)
 * and the DOM SVG <Gem /> component, so every gem in PRISM CLEAVE is cut
 * with exactly the same facets and lit from the same light direction.
 */

export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ];
}

/** amt in [-1, 1]: negative mixes toward deep ink, positive toward white. */
export function shadeHex(hex: string, amt: number, alpha = 1): string {
  const [r, g, b] = hexToRgb(hex);
  const ink: Rgb = [4, 6, 14];
  const t = Math.max(-1, Math.min(1, amt));
  const target = t >= 0 ? [255, 255, 255] : ink;
  const k = Math.abs(t);
  const mix = (c: number, d: number) => Math.round(c + (d - c) * k);
  return `rgba(${mix(r, target[0])}, ${mix(g, target[1])}, ${mix(b, target[2])}, ${alpha})`;
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface GemFacet {
  points: Array<[number, number]>;
  /** shade amount for shadeHex */
  shade: number;
}

export interface GemGeometry {
  outer: Array<[number, number]>;
  table: Array<[number, number]>;
  facets: GemFacet[];
}

const LIGHT = (() => {
  const x = -0.55;
  const y = -0.83;
  const l = Math.hypot(x, y);
  return [x / l, y / l] as const;
})();

/**
 * Top view of a brilliant-style cut: `sides`-gon girdle, smaller table,
 * each crown facet split into two star triangles + one kite.
 */
export function buildGemGeometry(
  cx: number,
  cy: number,
  radius: number,
  sides = 8,
  tableRatio = 0.5,
): GemGeometry {
  const start = -Math.PI / 2 + Math.PI / sides;
  const outer: Array<[number, number]> = [];
  const table: Array<[number, number]> = [];
  for (let i = 0; i < sides; i++) {
    const a = start + (i / sides) * Math.PI * 2;
    outer.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
    table.push([cx + Math.cos(a) * radius * tableRatio, cy + Math.sin(a) * radius * tableRatio]);
  }

  const facets: GemFacet[] = [];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a0 = start + (i / sides) * Math.PI * 2;
    const a1 = start + (j / sides) * Math.PI * 2 + (j === 0 ? Math.PI * 2 : 0);
    const am = (a0 + a1) * 0.5;
    const mid: [number, number] = [
      cx + Math.cos(am) * radius * 0.97,
      cy + Math.sin(am) * radius * 0.97,
    ];
    const lit = (ang: number) => Math.cos(ang) * LIGHT[0] + Math.sin(ang) * LIGHT[1];
    const bA = lit(am - 0.32);
    const bB = lit(am + 0.32);
    const bK = lit(am);
    facets.push({ points: [outer[i], mid, table[i]], shade: bA * 0.5 - 0.05 });
    facets.push({ points: [mid, outer[j], table[j]], shade: bB * 0.5 - 0.12 });
    facets.push({ points: [table[i], mid, table[j]], shade: bK * 0.32 + 0.08 });
  }

  return { outer, table, facets };
}

export function polygonPath(points: Array<[number, number]>): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ') + ' Z';
}
