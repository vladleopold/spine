import { createHash } from 'node:crypto';

const VALID_MODES = new Set(['google-account', 'anonymous-browser']);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function safeMode(uploader) {
  return VALID_MODES.has(uploader?.mode) ? uploader.mode : 'anonymous-browser';
}

function removedUploaderFields(uploader) {
  if (!uploader || typeof uploader !== 'object' || Array.isArray(uploader)) return [];
  return Object.keys(uploader).filter((key) => key !== 'mode').sort();
}

function sha256OfCanonical(value) {
  return sha256(canonicalJson(value));
}

export function hashSourceProofPayload(proof) {
  const payload = clone(proof);
  delete payload.proofHash;
  if (payload.blockchain && typeof payload.blockchain === 'object') {
    payload.blockchain.recommendedAnchorPayload = '';
  }
  return sha256OfCanonical(payload);
}

export function hashBlockchainAnchorPayload(anchor) {
  const payload = clone(anchor);
  delete payload.anchorHash;
  delete payload.recommendedAnchorPayload;
  delete payload.blockchain;
  delete payload.anchorPath;
  delete payload.anchorUrl;
  return sha256OfCanonical(payload);
}

export function redactSourceProof(proof, { redactedAt = new Date().toISOString() } = {}) {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof) || proof.type !== 'SpineLinkSourceProof') {
    return { value: proof, changed: false };
  }

  const removed = removedUploaderFields(proof.uploader);
  if (removed.length === 0) return { value: proof, changed: false };

  const out = clone(proof);
  const previousProofHash = /^[a-f0-9]{64}$/i.test(String(proof.proofHash || ''))
    ? String(proof.proofHash).toLowerCase()
    : hashSourceProofPayload(proof);

  out.version = 2;
  out.uploader = { mode: safeMode(proof.uploader) };
  out.privacyRedaction = {
    schemaVersion: 1,
    redactedAt,
    previousVersion: Number(proof.version) || 1,
    previousProofHash,
    removedUploaderFields: removed,
  };

  delete out.proofHash;
  if (out.blockchain && typeof out.blockchain === 'object') {
    out.blockchain.recommendedAnchorPayload = '';
  }
  const newProofHash = hashSourceProofPayload(out);
  out.proofHash = newProofHash;
  if (out.blockchain && typeof out.blockchain === 'object') {
    out.blockchain.recommendedAnchorPayload = `sha256:${newProofHash}`;
  }

  return { value: out, changed: true };
}

export function redactBlockchainAnchor(anchor, {
  redactedProofHash,
  redactedAt = new Date().toISOString(),
} = {}) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor) || anchor.type !== 'SpineLinkGitHubBlockchainAnchor') {
    return { value: anchor, changed: false };
  }

  const removed = removedUploaderFields(anchor.uploader);
  const nextProofHash = /^[a-f0-9]{64}$/i.test(String(redactedProofHash || ''))
    ? String(redactedProofHash).toLowerCase()
    : String(anchor.sourceProofHash || '');
  const legal = anchor.legalEvidence && typeof anchor.legalEvidence === 'object' ? anchor.legalEvidence : {};
  const legalNeedsUpdate = /browser\/account identity hashes|browser environment evidence|anonymous browser\/account identifiers are pseudonymous|email is stored only as sha-256/i.test(
    `${String(legal.statement || '')} ${String(legal.privacy || '')}`,
  );
  const proofHashNeedsUpdate = Boolean(nextProofHash && nextProofHash !== anchor.sourceProofHash);
  if (removed.length === 0 && !legalNeedsUpdate && !proofHashNeedsUpdate) {
    return { value: anchor, changed: false };
  }

  const out = clone(anchor);
  out.version = Math.max(2, Number(anchor.version) || 1);
  out.uploader = { mode: safeMode(anchor.uploader) };
  if (nextProofHash) out.sourceProofHash = nextProofHash;
  out.legalEvidence = {
    ...legal,
    statement: 'This record links source-file SHA-256 hashes, uploader sign-in mode and repository writes for source-origin evidence.',
    privacy: 'This public record stores only uploader sign-in mode. Browser/device identifiers, environment telemetry and email digests were removed in a privacy redaction.',
  };
  out.privacyRedaction = {
    schemaVersion: 1,
    redactedAt,
    previousVersion: Number(anchor.version) || 1,
    previousAnchorHash: /^[a-f0-9]{64}$/i.test(String(anchor.anchorHash || '')) ? String(anchor.anchorHash).toLowerCase() : '',
    previousSourceProofHash: String(anchor.sourceProofHash || ''),
    removedUploaderFields: removed,
  };

  delete out.anchorHash;
  delete out.recommendedAnchorPayload;
  const newAnchorHash = hashBlockchainAnchorPayload(out);
  out.anchorHash = newAnchorHash;
  out.recommendedAnchorPayload = `sha256:${newAnchorHash}`;
  if (out.blockchain && typeof out.blockchain === 'object') {
    if (out.blockchain.status === 'disabled' && !out.blockchain.transactionHash) {
      out.blockchain.transactionData = `0x${newAnchorHash}`;
    }
  }

  return { value: out, changed: true };
}

export function redactPublicIndex(value, { redactedAt = new Date().toISOString() } = {}) {
  let changed = false;
  const visit = (node) => {
    if (Array.isArray(node)) {
      return node.map((entry) => visit(entry));
    }
    if (!node || typeof node !== 'object') return node;

    if (node.type === 'SpineLinkSourceProof') {
      const result = redactSourceProof(node, { redactedAt });
      changed ||= result.changed;
      return result.value;
    }
    if (node.type === 'SpineLinkGitHubBlockchainAnchor') {
      const result = redactBlockchainAnchor(node, { redactedAt });
      changed ||= result.changed;
      return result.value;
    }

    const out = { ...node };
    if ('ownerEmail' in out) {
      if (typeof out.ownerEmail === 'string' && out.ownerEmail.trim()) {
        out.ownerEmailSha256 = /^[a-f0-9]{64}$/i.test(String(out.ownerEmailSha256 || ''))
          ? String(out.ownerEmailSha256).toLowerCase()
          : sha256(out.ownerEmail.trim().toLowerCase());
      }
      delete out.ownerEmail;
      changed = true;
    }
    if ('ownerAnonFingerprint' in out) {
      delete out.ownerAnonFingerprint;
      changed = true;
    }
    if (out.sourceProof && typeof out.sourceProof === 'object') {
      const proofResult = redactSourceProof(out.sourceProof, { redactedAt });
      out.sourceProof = proofResult.value;
      changed ||= proofResult.changed;
    }
    if (out.blockchainAnchor && typeof out.blockchainAnchor === 'object') {
      const anchorResult = redactBlockchainAnchor(out.blockchainAnchor, {
        redactedProofHash: out.sourceProof?.proofHash,
        redactedAt,
      });
      out.blockchainAnchor = anchorResult.value;
      changed ||= anchorResult.changed;
    }

    for (const [key, child] of Object.entries(out)) {
      if (key === 'sourceProof' || key === 'blockchainAnchor') continue;
      const next = visit(child);
      if (next !== child) out[key] = next;
    }
    return out;
  };

  return { value: visit(value), changed };
}
