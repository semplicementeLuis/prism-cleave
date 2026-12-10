const SAFE_HOST_RE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

export interface ResolvePublicOriginInput {
  hostHeader?: string;
  forwardedHostHeader?: string;
  isBehindHttpsProxy: boolean;
  publicHttpsUrl: string | null;
  fallbackOrigin: string;
}

function sanitizeHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(',')[0]?.trim();
  if (!first || !SAFE_HOST_RE.test(first)) return null;
  return first;
}

/**
 * Resolves the canonical public origin (`https://...` or `http://...`) for social preview meta tags
 * (`og:image`, `twitter:image`, `og:url`), strictly validating Host / X-Forwarded-Host headers.
 */
export function resolvePublicOrigin(opts: ResolvePublicOriginInput): string {
  const host = sanitizeHost(opts.forwardedHostHeader) ?? sanitizeHost(opts.hostHeader);

  if (opts.isBehindHttpsProxy && host) {
    return `https://${host}`;
  }

  if (opts.publicHttpsUrl) {
    try {
      const parsed = new URL(opts.publicHttpsUrl);
      if (parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // fall through
    }
  }

  if (host) {
    return `http://${host}`;
  }

  return opts.fallbackOrigin;
}

/**
 * Rewrites relative social preview paths (`/og-card.jpg`, `og:url`) in `index.html` to absolute
 * URLs using `origin`, as required by Twitterbot and Open Graph scrapers.
 */
export function injectAbsoluteSocialUrls(html: string, origin: string): string {
  let safeOrigin: string;
  try {
    safeOrigin = new URL(origin).origin;
  } catch {
    return html;
  }

  return html
    .replaceAll('content="/og-card.jpg"', `content="${safeOrigin}/og-card.jpg"`)
    .replaceAll('property="og:url" content="/"', `property="og:url" content="${safeOrigin}/"`);
}
