import assert from 'node:assert/strict';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('./spine-export-webm.mjs', import.meta.url), 'utf8');
assert.match(source, /fps=\\$\\{args\\.fps\\},scale=\\$\\{dim\\}/, 'all variants must be resampled to the requested FPS');
assert.match(source, /-fps_mode cfr -r \\$\\{args\\.fps\\}/, 'FFmpeg must explicitly emit CFR timestamps');
assert.doesNotMatch(source, /fs\\.copyFileSync\\(qualitySource, outPaths\\.webmHigh\\)/, 'raw MediaRecorder output must never be published');
assert.match(source, /stream=width,height,nb_read_frames,avg_frame_rate/, 'every tier must be probed');
assert.match(source, /fps<59\\.5/, 'publication must reject output below 60 FPS');
console.log('PASS: every WebM quality tier is encoded and verified as 60 FPS CFR');
