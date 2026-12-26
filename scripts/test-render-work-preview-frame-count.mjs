import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./render-work.mjs', import.meta.url), 'utf8');

assert.match(
  source,
  /previewFrameCount:\s*meta\.previewFrameCount/,
  'the root preview index update must publish the ffprobe-verified frame count',
);
assert.match(
  source,
  /previewFps:\s*meta\.previewFps/,
  'the root preview index update must publish the ffprobe-verified frame rate',
);
assert.match(
  source,
  /qualityWidths:\s*meta\.qualityWidths,\s*previewDuration:\s*meta\.animationDuration,\s*previewFrameCount:\s*meta\.previewFrameCount,\s*previewFps:\s*meta\.previewFps/,
  'each allAnimationPreviews entry must publish its own verified frame count',
);

console.log('RENDER_WORK_PREVIEW_FRAME_COUNT_TESTS_PASS');
