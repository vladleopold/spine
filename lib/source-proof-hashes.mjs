import { createHash } from 'node:crypto';

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sanitizeSha256(value = '') {
  const hash = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : '';
}

export function sourceProofHashFor(sourceProof) {
  if (!sourceProof || typeof sourceProof !== 'object') return '';
  const provided = sanitizeSha256(sourceProof.proofHash);
  const payload = JSON.parse(JSON.stringify(sourceProof));
  delete payload.proofHash;
  if (payload.blockchain && typeof payload.blockchain === 'object') {
    payload.blockchain.recommendedAnchorPayload = '';
  }
  const calculated = sha256Hex(canonicalJson(payload));
  if (provided && calculated !== provided) throw new Error('Source proof hash mismatch');
  return provided || calculated;
}

export function blockchainAnchorHashFor(anchor) {
  if (!anchor || typeof anchor !== 'object') return '';
  const provided = sanitizeSha256(anchor.anchorHash);
  const payload = JSON.parse(JSON.stringify(anchor));
  delete payload.anchorHash;
  delete payload.recommendedAnchorPayload;
  delete payload.blockchain;
  const calculated = sha256Hex(canonicalJson(payload));
  if (provided && calculated !== provided) throw new Error('Blockchain anchor hash mismatch');
  return provided || calculated;
}
