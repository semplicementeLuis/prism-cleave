import { useId, type CSSProperties } from 'react';
import { buildGemGeometry, polygonPath, shadeHex } from './gemMath.js';

export const GEM_COLORS = {
  ice: '#8fe3ff',
  sapphire: '#5b8cff',
  ruby: '#ff3d6e',
  emerald: '#2fe0a0',
  topaz: '#ffc95c',
  amber: '#ff9f43',
  diamond: '#e6eefb',
  bronze: '#e08a56',
  amethyst: '#b48cff',
} as const;

interface GemProps {
  color?: string;
  size?: number;
  sides?: number;
  dim?: boolean;
  glow?: boolean;
  sparkle?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Faceted cut gem (top view). Shares geometry with the canvas HUD gems. */
export function Gem({
  color = GEM_COLORS.ice,
  size = 24,
  sides = 8,
  dim = false,
  glow = true,
  sparkle = true,
  className = '',
  style,
}: GemProps) {
  const uid = useId().replace(/:/g, '');
  const geo = buildGemGeometry(50, 50, 46, sides, 0.5);
  const tableId = `gt${uid}`;
  return (
    <svg
      className={`gem ${dim ? 'gem-dim' : ''} ${glow ? 'gem-glow' : ''} ${className}`}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
      style={{ ...style, ['--gem' as string]: color }}
    >
      <defs>
        <linearGradient id={tableId} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor={shadeHex(color, 0.62)} />
          <stop offset="0.5" stopColor={shadeHex(color, 0.12)} />
          <stop offset="1" stopColor={shadeHex(color, -0.28)} />
        </linearGradient>
      </defs>
      <path d={polygonPath(geo.outer)} fill={shadeHex(color, -0.35)} />
      {geo.facets.map((f, i) => (
        <path key={i} d={polygonPath(f.points)} fill={shadeHex(color, f.shade)} />
      ))}
      <path d={polygonPath(geo.table)} fill={`url(#${tableId})`} />
      <g stroke="rgba(255,255,255,0.28)" strokeWidth="0.7" fill="none" strokeLinejoin="round">
        {geo.facets.map((f, i) => (
          <path key={i} d={polygonPath(f.points)} />
        ))}
      </g>
      <path d={polygonPath(geo.outer)} fill="none" stroke={shadeHex(color, 0.55)} strokeWidth="1.6" />
      {sparkle && (
        <path
          className="gem-sparkle"
          d="M36 23 L38.2 31.8 L47 34 L38.2 36.2 L36 45 L33.8 36.2 L25 34 L33.8 31.8 Z"
          fill="#ffffff"
        />
      )}
    </svg>
  );
}

type IconName =
  | 'pause'
  | 'play'
  | 'settings'
  | 'trophy'
  | 'refresh'
  | 'close'
  | 'mouse'
  | 'phone'
  | 'scan'
  | 'target'
  | 'sound'
  | 'mute'
  | 'recenter'
  | 'check';

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className: 'ui-icon',
  };
  switch (name) {
    case 'pause':
      return (
        <svg {...common}>
          <path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={2.2} />
        </svg>
      );
    case 'play':
      return (
        <svg {...common}>
          <path d="M8 5.2 18.5 12 8 18.8Z" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <path d="M12 2.8 19.9 7.4v9.2L12 21.2l-7.9-4.6V7.4Z" />
          <circle cx="12" cy="12" r="3.1" />
        </svg>
      );
    case 'trophy':
      return (
        <svg {...common}>
          <path d="M7.5 4h9v4.5a4.5 4.5 0 0 1-9 0Z" />
          <path d="M7.5 5.5H4.8v1.2A2.8 2.8 0 0 0 7.6 9.5M16.5 5.5h2.7v1.2a2.8 2.8 0 0 1-2.8 2.8M12 13v3.5M8.5 20h7M9.5 16.5h5l.6 3.5H8.9Z" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
          <path d="M19.8 4.2v4.4h-4.4" />
        </svg>
      );
    case 'close':
      return (
        <svg {...common}>
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      );
    case 'mouse':
      return (
        <svg {...common}>
          <rect x="7" y="3.5" width="10" height="17" rx="5" />
          <path d="M12 7v3" />
        </svg>
      );
    case 'phone':
      return (
        <svg {...common}>
          <rect x="7" y="2.8" width="10" height="18.4" rx="2.4" />
          <path d="M10.8 18h2.4" />
        </svg>
      );
    case 'scan':
      return (
        <svg {...common}>
          <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
          <path d="M8 12h8" />
        </svg>
      );
    case 'target':
      return (
        <svg {...common}>
          <path d="M12 3 21 12 12 21 3 12Z" />
          <path d="M12 8.5 15.5 12 12 15.5 8.5 12Z" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'sound':
      return (
        <svg {...common}>
          <path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3Z" />
          <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
        </svg>
      );
    case 'mute':
      return (
        <svg {...common}>
          <path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3Z" />
          <path d="M16 9.5l5 5M21 9.5l-5 5" />
        </svg>
      );
    case 'recenter':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="6.5" />
          <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
          <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="M5 12.5 10 17.5 19 7" strokeWidth={2} />
        </svg>
      );
  }
}

/** Ornamental hairline divider with a small centered gem. */
export function GemRule({ color = GEM_COLORS.ice, width = 180 }: { color?: string; width?: number }) {
  return (
    <div className="gem-rule" style={{ width }} aria-hidden="true">
      <span className="gem-rule-line" />
      <Gem color={color} size={14} sparkle={false} />
      <span className="gem-rule-line" />
    </div>
  );
}

export function rankGemColor(rank: number): string | null {
  if (rank === 1) return GEM_COLORS.topaz;
  if (rank === 2) return GEM_COLORS.diamond;
  if (rank === 3) return GEM_COLORS.bronze;
  return null;
}
