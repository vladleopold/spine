import assert from 'node:assert/strict';
import fs from 'node:fs';

const logPath = process.argv[2];
assert.ok(logPath, 'usage: node scripts/test-slot35-runtime-diagnostics.mjs <renderer-log>');
const log = fs.readFileSync(logPath, 'utf8');
const marker = 'SPINE_RUNTIME_READY_DIAGNOSTICS=';
const line = log.split(/\r?\n/).find((entry) => entry.includes(marker + '{'));
assert.ok(line, 'runtime diagnostics JSON must be present');
const diagnostics = JSON.parse(line.slice(line.indexOf(marker) + marker.length));

assert.equal(diagnostics.atlasPageCount, 1, 'one Ranger atlas page must be parsed');
assert.equal(diagnostics.loadedAtlasPageCount, 1, 'Ranger atlas texture must be loaded');
assert.equal(diagnostics.assetErrorCount, 0, 'runtime asset manager must report no errors');
assert.equal(diagnostics.gl?.error, 0, 'WebGL must report no GL error');
assert.equal(diagnostics.gl?.contextLost, false, 'WebGL context must remain available');
assert.equal(diagnostics.boundsFinite, true, 'animated skeleton bounds must be finite');
assert.equal(diagnostics.nonFiniteBoneCount, 0, 'all animated bone matrices must be finite');
assert.equal(diagnostics.nonFiniteWorldVertexCount, 0, 'all animated world vertices must be finite');
assert.equal(diagnostics.viewport?.valid, true, 'the active player viewport must be valid');
assert.equal(diagnostics.activeAttachedSlotCount, diagnostics.attachedSlotCount,
  'all attached source slots must remain active');
assert.equal(diagnostics.renderableAttachmentCount, diagnostics.attachedSlotCount,
  'all attached source slots must retain renderable attachment types');
assert.ok(diagnostics.boneDiagnostics.length > 0);
assert.ok(diagnostics.boneDiagnostics.every((bone) =>
  bone.localTransformFinite && bone.matrixFinite),
'all bone local transforms and world matrices must be finite');
assert.ok(diagnostics.attachmentDiagnostics.length > 0);
assert.ok(diagnostics.attachmentDiagnostics.every((attachment) =>
  attachment.nonFiniteWorldVertexCount === 0 &&
  !attachment.worldVertexError &&
  attachment.regionPageTexture),
'all source attachments must have finite vertices and a loaded atlas page texture');

for (const poseName of ['setupPose', 'noIkPose', 'manualNoIkPose']) {
  const pose = diagnostics[poseName];
  assert.ok(pose, `${poseName} diagnostic must be present`);
  assert.equal(pose.boundsFinite, true, `${poseName} bounds must be finite`);
  assert.equal(pose.nonFiniteBoneCount, 0, `${poseName} bones must be finite`);
  assert.equal(pose.nonFiniteWorldVertexCount, 0, `${poseName} vertices must be finite`);
}
assert.equal(diagnostics.noIkDiagnosticError, false,
  'the no-IK isolation probe must complete without errors');

const curvedTimelines = diagnostics.timelineDiagnostics.filter((timeline) =>
  Array.isArray(timeline.curves) && timeline.curves.length > 0);
assert.ok(curvedTimelines.length > 0, 'Ranger must exercise Bezier timeline curves');
assert.ok(curvedTimelines.every((timeline) =>
  timeline.framesFinite && timeline.curvesFinite && timeline.curveSampleFinite),
'legacy curve arrays must normalize into finite runtime Bezier samples');

assert.match(log, /LEGACY_SPINE38_CURVE_ARRAYS_NORMALIZED=116/,
  'all 116 Ranger Spine 3.8 Bezier arrays must be normalized');
assert.match(log, /VISIBLE_COMPOSITED_SPINE_CANVAS/,
  'the rendered Spine canvas must contain visible pixels');
assert.match(log, /REALTIME_CANVAS_CAPTURE_PASS VISIBLE_FRAMES=60 DISTINCT=\\d+/,\n  'the compositor capture must contain 60 visible frames');
assert.match(log, /PREVIEW_MOTION_ACCEPTED \\{\"decoded\":60,\"nonzero\":60,\"distinct\":60\\}/,\n  'the final decoded preview must contain 60 nonzero distinct frames');
assert.match(log, /PREVIEW_MOTION_ACCEPTED/,
  'the preview must pass motion validation');
assert.match(log, /"ok":true/,
  'the local exporter must report a successful result');
assert.match(log, /WebM saved:/, 'the local WebM must be written');
assert.match(log, /All three WebP posters verified/,
  'all three poster sizes must be verified against their own WebM frame zero');

console.log('PASS slot 35 runtime transforms, atlas, viewport, animation motion and local WebM/posters');
