import { createPublicKey, verify as verifySignature } from 'node:crypto';

const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const GITHUB_OIDC_JWKS_URL = GITHUB_OIDC_ISSUER + '/.well-known/jwks';
let jwksCache = null;
let jwksCacheExpiresAt = 0;

function decodeSegment(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('malformed');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

function unauthorized() {
  const error = new Error('GitHub Actions OIDC token is not authorized');
  error.statusCode = 401;
  return error;
}

async function getJwk(kid, fetchImpl) {
  const now = Date.now();
  if (fetchImpl === globalThis.fetch && jwksCache && jwksCacheExpiresAt > now) {
    const cached = jwksCache.find((key) => key.kid === kid);
    if (cached) return cached;
  }

  const response = await fetchImpl(GITHUB_OIDC_JWKS_URL, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error('GitHub Actions OIDC keys are unavailable');
  const payload = await response.json();
  if (!Array.isArray(payload?.keys)) throw new Error('GitHub Actions OIDC keys are invalid');
  const keys = payload.keys.filter((key) =>
    key && key.kid && key.kty === 'RSA' && key.use === 'sig' && (!key.alg || key.alg === 'RS256')
  );
  if (fetchImpl === globalThis.fetch) {
    jwksCache = keys;
    jwksCacheExpiresAt = now + 5 * 60 * 1000;
  }
  return keys.find((key) => key.kid === kid) || null;
}

/**
 * Verify a GitHub Actions OIDC JWT for one exact repository/workflow.
 * The caller must supply the expected audience, repository ID and workflow ref.
 */
export async function verifyGitHubActionsOidcToken(token, {
  audience,
  repository,
  repositoryId,
  workflowRef,
  nowSeconds = Math.floor(Date.now() / 1000),
  fetchImpl = globalThis.fetch,
} = {}) {
  try {
    if (!audience || !repository || !repositoryId || !workflowRef || typeof fetchImpl !== 'function') {
      throw unauthorized();
    }
    const parts = String(token || '').split('.');
    if (parts.length !== 3) throw unauthorized();
    const header = decodeSegment(parts[0]);
    const claims = decodeSegment(parts[1]);
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      throw unauthorized();
    }

    const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
    const expectedSubject = 'repo:' + repository + ':ref:refs/heads/main';
    const now = Number(nowSeconds);
    const issuedAt = Number(claims?.iat);
    const expiresAt = Number(claims?.exp);
    const notBefore = claims?.nbf == null ? 0 : Number(claims.nbf);
    const authorized =
      claims?.iss === GITHUB_OIDC_ISSUER &&
      audiences.includes(audience) &&
      claims?.sub === expectedSubject &&
      claims?.repository === repository &&
      String(claims?.repository_id || '') === String(repositoryId) &&
      claims?.ref === 'refs/heads/main' &&
      claims?.event_name === 'repository_dispatch' &&
      claims?.workflow_ref === workflowRef &&
      /^\d{1,24}$/.test(String(claims?.run_id || '')) &&
      /^\d{1,4}$/.test(String(claims?.run_attempt || '')) &&
      Number.isFinite(issuedAt) &&
      Number.isFinite(expiresAt) &&
      Number.isFinite(notBefore) &&
      issuedAt <= now + 60 &&
      expiresAt > now &&
      expiresAt > issuedAt &&
      expiresAt - issuedAt <= 900 &&
      notBefore <= now;

    if (!authorized) throw unauthorized();

    const jwk = await getJwk(header.kid, fetchImpl);
    if (!jwk) {
      const error = new Error('GitHub Actions OIDC signing key was not found');
      error.statusCode = 401;
      throw error;
    }

    const signingInput = parts[0] + '.' + parts[1];
    const signature = Buffer.from(parts[2], 'base64url');
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const valid = verifySignature('RSA-SHA256', Buffer.from(signingInput), publicKey, signature);
    if (!valid) {
      const error = new Error('GitHub Actions OIDC signature is invalid');
      error.statusCode = 401;
      throw error;
    }
    return claims;
  } catch (error) {
    if (error?.statusCode === 401) throw error;
    throw unauthorized();
  }
}
