const ISSUER = 'https://token.actions.githubusercontent.com';
const JWKS_URL = ISSUER + '/.well-known/jwks';
const EXPECTED_AUDIENCE = 'spine-link-export-credentials';
const EXPECTED_REPOSITORY = 'vladleopold/spine';
const EXPECTED_REPOSITORY_ID = '1224577144';
const EXPECTED_WORKFLOW_REF =
  'vladleopold/spine/.github/workflows/spine-link-project-export.yml@refs/heads/main';

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid token');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  return bytes;
}

function parseSegment(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private, max-age=0',
      Pragma: 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function claimsAreAuthorized(claims, nowSeconds) {
  const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
  const issuedAt = Number(claims?.iat);
  const expiresAt = Number(claims?.exp);
  const notBefore = claims?.nbf == null ? 0 : Number(claims.nbf);
  return claims?.iss === ISSUER &&
    audiences.includes(EXPECTED_AUDIENCE) &&
    claims?.sub === 'repo:' + EXPECTED_REPOSITORY + ':ref:refs/heads/main' &&
    claims?.repository === EXPECTED_REPOSITORY &&
    String(claims?.repository_id || '') === EXPECTED_REPOSITORY_ID &&
    claims?.repository_owner === 'vladleopold' &&
    claims?.ref === 'refs/heads/main' &&
    claims?.event_name === 'repository_dispatch' &&
    claims?.workflow_ref === EXPECTED_WORKFLOW_REF &&
    /^\d{1,24}$/.test(String(claims?.run_id || '')) &&
    /^\d{1,4}$/.test(String(claims?.run_attempt || '')) &&
    Number.isFinite(issuedAt) &&
    Number.isFinite(expiresAt) &&
    Number.isFinite(notBefore) &&
    issuedAt <= nowSeconds + 60 &&
    expiresAt > nowSeconds &&
    expiresAt > issuedAt &&
    expiresAt - issuedAt <= 900 &&
    notBefore <= nowSeconds;
}

async function verifyGitHubActionsToken(token, fetcher = fetch) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('unauthorized');
  const header = parseSegment(parts[0]);
  const claims = parseSegment(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid ||
      !claimsAreAuthorized(claims, now)) {
    throw new Error('unauthorized');
  }

  const jwksResponse = await fetcher(JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!jwksResponse.ok) throw new Error('jwks unavailable');
  const jwks = await jwksResponse.json();
  if (!Array.isArray(jwks?.keys)) throw new Error('jwks invalid');
  const jwk = jwks.keys.find((key) =>
    key?.kid === header.kid &&
    key.kty === 'RSA' &&
    key.use === 'sig' &&
    (!key.alg || key.alg === 'RS256')
  );
  if (!jwk) throw new Error('unknown signing key');

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signature = decodeBase64Url(parts[2]);
  const signingInput = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signature,
    signingInput,
  );
  if (!valid) throw new Error('invalid signature');
  return claims;
}

function decodeHtmlText(value) {
  return String(value || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2f;|&#47;/gi, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

function isOfficialDownloadHost(url) {
  return url.protocol === 'https:' &&
    (url.hostname === 'esotericsoftware.com' || url.hostname.endsWith('.esotericsoftware.com'));
}

export function extractLinuxDownloadUrl(html, baseUrl) {
  const base = new URL(baseUrl);
  if (!isOfficialDownloadHost(base)) throw new Error('invalid license portal host');
  const anchors = [...String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  for (const anchor of anchors) {
    const hrefMatch = anchor[1].match(/\bhref\s*=\s*(["'])(.*?)\1/i);
    if (!hrefMatch) continue;
    const label = decodeHtmlText(anchor[2]);
    const rawHref = hrefMatch[2].replace(/&amp;/gi, '&').replace(/\\\//g, '/').trim();
    if (!/linux/i.test(label + ' ' + rawHref)) continue;
    let candidate;
    try {
      candidate = new URL(rawHref, base);
    } catch {
      continue;
    }
    if (isOfficialDownloadHost(candidate) && candidate.href.length <= 2048) {
      return candidate.href;
    }
  }
  throw new Error('Linux download URL not found');
}

async function getAuthorizedDownloadUrl(portalUrl, fetcher = fetch) {
  const portal = new URL(portalUrl);
  if (!isOfficialDownloadHost(portal)) throw new Error('invalid portal');
  const response = await fetcher(portal.href, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error('portal unavailable');
  const finalUrl = new URL(response.url || portal.href);
  if (!isOfficialDownloadHost(finalUrl)) throw new Error('portal redirected outside official domain');
  const html = await response.text();
  if (html.length > 5_000_000) throw new Error('portal response too large');
  return extractLinuxDownloadUrl(html, finalUrl.href);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'spine-license-relay' });
    }
    if (request.method !== 'POST' || url.pathname !== '/credentials') {
      return json({ error: 'Not found' }, 404);
    }

    const authorization = request.headers.get('Authorization') || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return json({ error: 'Unauthorized' }, 401);

    if (!env.SPINE_LICENSE || !env.SPINE_LICENSE_PORTAL_URL) {
      return json({ error: 'License relay is not configured' }, 503);
    }

    try {
      await verifyGitHubActionsToken(tokenMatch[1]);
    } catch {
      return json({ error: 'Unauthorized' }, 401);
    }

    let linuxUrl;
    try {
      linuxUrl = await getAuthorizedDownloadUrl(env.SPINE_LICENSE_PORTAL_URL);
    } catch {
      return json({ error: 'Authorized Spine download link is unavailable' }, 503);
    }

    return json({
      license: String(env.SPINE_LICENSE),
      linuxUrl,
      version: '4.3.26',
    });
  },
};
