#!/usr/bin/env node
// Regression guard: published preview exports must default to 60fps end-to-end.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./spine-export-webm.mjs', import.meta.url), 'utf8');

assert.match(source, /fps:\s*60\s*,/, 'new preview exports must default to 60fps');
assert.match(source, /canvas\.captureStream\(\$\{args\.fps\}\)/,
  'MediaRecorder capture must use the selected export frame rate');
assert.match(source, /Math\.ceil\(captureDuration\s*\*\s*args\.fps\)/,
  'deterministic frame capture must scale its frame count to the selected frame rate');
assert.match(source, /-framerate',\s*String\(args\.fps\)/,
  'deterministic alpha fallback must encode at the selected frame rate');
assert.match(source, /-g \$\{args\.fps\}/,
  'VP9 quality outputs must use a frame-rate-matched GOP');

console.log('PREVIEW_EXPORT_DEFAULT_60FPS_TESTS_PASS');
