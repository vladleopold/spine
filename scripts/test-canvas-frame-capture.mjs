import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./spine-export-webm.mjs', import.meta.url), 'utf8');

assert.match(
  source,
  /window\.__captureCanvas\(\)[\s\S]{0,240}toDataURL\(['"]image\/png['"]\)/,
  'real-time WebGL recovery must read PNG pixels from the same player canvas that passed the live readPixels visibility probe'
);
assert.ok(
  !source.includes('canvasHost.screenshot('),
  'the recovery path must not switch to Playwright element screenshots, which produced blank frames while the live WebGL buffer was visibly populated'
);
assert.match(
  source,
  /hasVisibleScreenshotPixels\(rgb\)[\s\S]*?frameHashes\.add/,
  'captured canvas frames must still pass the strict visibility and changing-frame gates'
);


const targetVerifier = fs.readFileSync(new URL('./verify-live-target-player.mjs', import.meta.url), 'utf8');
assert.match(
  targetVerifier,
  /activeCanvas\.toDataURL\('image\/png'\)/,
  'the exact production target playback verifier must sample the same WebGL drawing buffer'
);
assert.ok(
  !targetVerifier.includes('canvas.screenshot('),
  'the production target verifier must not use the known-unreliable compositor screenshot surface'
);
const workflow = fs.readFileSync(new URL('../.github/workflows/spine-export-webm.yml', import.meta.url), 'utf8');
assert.ok(
  workflow.indexOf('run: node scripts/render-work.mjs') < workflow.indexOf('run: node scripts/verify-live-target-player.mjs'),
  'live target verification must run after the repaired preview has been published'
);

console.log('PASS real-time WebGL recovery and live target verification use the verified Spine canvas');
