import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectAtlasSourceBundle } from './lib/atlas-source-integrity.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-source-diagnostics-'));
function png(name, width, height) {
  const bytes = Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes, 0);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  fs.writeFileSync(path.join(root, name), bytes);
}
try {
  fs.writeFileSync(path.join(root, 'hero.skel'), 'fixture');
  fs.writeFileSync(path.join(root, 'hero.atlas'),
    'hero.png\nsize: 64,64\nformat: RGBA8888\n\nmissing/hero-glow.png\nsize: 32,32\nformat: RGBA8888\n');
  png('hero.png', 64, 64);
  fs.writeFileSync(path.join(root, 'other.json'), JSON.stringify({ bones: [], animations: {} }));

  const result = inspectAtlasSourceBundle(root, ['other.json', 'hero.skel', 'hero.atlas', 'hero.png'], 'hero.skel');
  assert.equal(result.complete, false);
  assert.equal(result.selectedSkeleton, 'hero.skel');
  assert.equal(result.selectedAtlas, 'hero.atlas');
  assert.deepEqual(result.expectedAtlasPages.map(page => page.name),
    ['hero.png', 'missing/hero-glow.png']);
  assert.deepEqual(result.foundTextures.map(texture => texture.name), ['hero.png']);
  assert.deepEqual(result.missingPaths, ['missing/hero-glow.png']);
  assert.deepEqual(result.missingComponents, []);
  console.log('PASS structured source bundle diagnostics report exact missing atlas page paths');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
