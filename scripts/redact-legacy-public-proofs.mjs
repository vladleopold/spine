import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildLibrary01PreviewIndex } from './build-library01-preview-index.mjs';
import {
  redactSourceProof,
  redactBlockchainAnchor,
  redactPublicIndex,
} from '../lib/public-proof-redaction.mjs';

const ROOT = process.cwd();
const CHECK_ONLY = process.argv.includes('--check');
const REDACTED_AT = process.env.PUBLIC_PROOF_REDACTION_AT || new Date().toISOString();

function trackedFiles() {
  // The repository contains large binary archive trees. Restrict Git's
  // output to the JSON artifacts this migration is allowed to touch.
  const result = execFileSync(
    'git',
    ['ls-files', '-z', '--', ':(glob)**/source-proof.json', ':(glob)**/blockchain-anchor.json', ':(glob)**/index.json', 'index.json'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return result.split('\0').filter(Boolean);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  } catch (error) {
    throw new Error(`Cannot parse tracked JSON file ${file}: ${error.message}`);
  }
}

function writeJson(file, value) {
  if (CHECK_ONLY) return;
  fs.writeFileSync(path.join(ROOT, file), JSON.stringify(value, null, 2) + '\n');
}

const files = trackedFiles();
const proofFiles = files.filter((file) => /(^|\/)source-proof\.json$/i.test(file));
const anchorFiles = files.filter((file) => /(^|\/)blockchain-anchor\.json$/i.test(file));
const indexFiles = files.filter((file) => /(^|\/)index\.json$/i.test(file));

let redactedProofs = 0;
let redactedAnchors = 0;
let redactedIndexes = 0;
const redactedProofHashes = new Map();
let needsChanges = false;

// Redact proofs first so sibling anchors can be updated to the new digest.
for (const file of proofFiles) {
  const original = readJson(file);
  const result = redactSourceProof(original, { redactedAt: REDACTED_AT });
  if (result.changed) {
    needsChanges = true;
    redactedProofs += 1;
    writeJson(file, result.value);
  }
  if (result.value?.type === 'SpineLinkSourceProof' && result.value.proofHash) {
    redactedProofHashes.set(file, result.value.proofHash);
  }
}

for (const file of anchorFiles) {
  const original = readJson(file);
  const siblingProof = path.join(path.dirname(file), 'source-proof.json');
  let redactedProofHash = '';
  if (fs.existsSync(path.join(ROOT, siblingProof))) {
    const proof = readJson(siblingProof);
    redactedProofHash = String(redactedProofHashes.get(siblingProof) || proof?.proofHash || '');
  }
  const result = redactBlockchainAnchor(original, { redactedProofHash, redactedAt: REDACTED_AT });
  if (result.changed) {
    needsChanges = true;
    redactedAnchors += 1;
    writeJson(file, result.value);
  }
}

for (const file of indexFiles) {
  const original = readJson(file);
  const result = redactPublicIndex(original, { redactedAt: REDACTED_AT });
  if (result.changed) {
    needsChanges = true;
    redactedIndexes += 1;
    writeJson(file, result.value);
  }
}

function synchronizePreviewIndex(entries) {
  const outputDir = path.join(ROOT, 'library_01', 'preview-index');
  const shards = buildLibrary01PreviewIndex(entries);
  const expectedFiles = new Set(['manifest.json']);
  let changedFiles = 0;

  fs.mkdirSync(outputDir, { recursive: true });
  for (const [prefix, items] of shards) {
    const fileName = prefix + '.json';
    expectedFiles.add(fileName);
    const filePath = path.join(outputDir, fileName);
    const expected = JSON.stringify(items);
    const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    if (current !== expected) {
      changedFiles += 1;
      needsChanges = true;
      if (!CHECK_ONLY) fs.writeFileSync(filePath, expected);
    }
  }

  const totalEntries = [...shards.values()].reduce((sum, items) => sum + items.length, 0);
  const manifest = {
    version: 1,
    totalEntries,
    shards: Object.fromEntries([...shards].map(([prefix, items]) => [prefix, items.length])),
  };
  const expectedManifest = JSON.stringify(manifest, null, 2) + '\n';
  const manifestPath = path.join(outputDir, 'manifest.json');
  const currentManifest = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, 'utf8') : null;
  if (currentManifest !== expectedManifest) {
    changedFiles += 1;
    needsChanges = true;
    if (!CHECK_ONLY) fs.writeFileSync(manifestPath, expectedManifest);
  }

  for (const fileName of fs.readdirSync(outputDir)) {
    if (!fileName.endsWith('.json') || expectedFiles.has(fileName)) continue;
    changedFiles += 1;
    needsChanges = true;
    if (!CHECK_ONLY) fs.unlinkSync(path.join(outputDir, fileName));
  }

  return changedFiles;
}

const previewIndexChanges = fs.existsSync(path.join(ROOT, 'library_01', 'index.json'))
  ? synchronizePreviewIndex(readJson('library_01/index.json'))
  : 0;

const summary = {
  trackedSourceProofFiles: proofFiles.length,
  trackedBlockchainAnchorFiles: anchorFiles.length,
  trackedIndexFiles: indexFiles.length,
  redactedProofFiles: redactedProofs,
  redactedAnchorFiles: redactedAnchors,
  redactedIndexFiles: redactedIndexes,
  synchronizedPreviewIndexFiles: previewIndexChanges,
  checkOnly: CHECK_ONLY,
};
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');

if (CHECK_ONLY && needsChanges) {
  process.stderr.write('Legacy public proof telemetry remains; run without --check to redact it.\n');
  process.exitCode = 1;
}
