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

console.log('PASS real-time WebGL recovery captures the verified Spine canvas buffer directly');
